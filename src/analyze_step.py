#!/usr/bin/env python3
"""Gmsh OpenCASCADE STEP geometry & SLM overhang analyzer for @casys/mcp-slm.

Reads a STEP file via gmsh.model.occ.importShapes, measures exact B-Rep part
volume (mm^3), surface area (mm^2), axis-aligned bounding box (mm), and face
counts, then builds a coarse surface triangulation via gmsh.model.mesh.generate(2)
to measure:
  - True 2D projected build-plate footprint (union of projected triangles, mm^2)
  - Real overhang triangle area (< 45 deg from build plate, elevated above plate)
  - Severe overhang area (< 30 deg), base contact area, mean overhang height,
    and shadow column volume beneath elevated overhangs relative to the selected
    build direction (+Z default, or -Z/+X/-X/+Y/-Y).
"""

import hashlib
import json
import math
import os
import sys

import gmsh
import numpy as np

BUILD_AXES: dict[str, tuple[np.ndarray, int, int, int]] = {
    # direction: (unit vector, plate_u_axis, plate_v_axis, build_axis_idx)
    "+Z": (np.array([0.0, 0.0, 1.0], dtype=float), 0, 1, 2),
    "-Z": (np.array([0.0, 0.0, -1.0], dtype=float), 0, 1, 2),
    "+X": (np.array([1.0, 0.0, 0.0], dtype=float), 1, 2, 0),
    "-X": (np.array([-1.0, 0.0, 0.0], dtype=float), 1, 2, 0),
    "+Y": (np.array([0.0, 1.0, 0.0], dtype=float), 0, 2, 1),
    "-Y": (np.array([0.0, -1.0, 0.0], dtype=float), 0, 2, 1),
}


def compute_projected_footprint_mm2(
    p0: np.ndarray,
    p1: np.ndarray,
    p2: np.ndarray,
    u_idx: int,
    v_idx: int,
    grid_res: int = 200,
) -> float:
    """Compute true 2D union footprint area on the build plate via fast grid rasterization."""
    u0, v0 = p0[:, u_idx], p0[:, v_idx]
    u1, v1 = p1[:, u_idx], p1[:, v_idx]
    u2, v2 = p2[:, u_idx], p2[:, v_idx]

    umin = float(min(u0.min(), u1.min(), u2.min()))
    umax = float(max(u0.max(), u1.max(), u2.max()))
    vmin = float(min(v0.min(), v1.min(), v2.min()))
    vmax = float(max(v0.max(), v1.max(), v2.max()))

    du_span = umax - umin
    dv_span = vmax - vmin
    if du_span <= 1e-9 or dv_span <= 1e-9:
        return 0.0

    # Allocate grid proportional to aspect ratio (up to grid_res on longest side)
    if du_span >= dv_span:
        nu = grid_res
        nv = max(24, int(round(grid_res * dv_span / du_span)))
    else:
        nv = grid_res
        nu = max(24, int(round(grid_res * du_span / dv_span)))

    cell_u = du_span / nu
    cell_v = dv_span / nv
    grid_u = umin + (np.arange(nu, dtype=float) + 0.5) * cell_u
    grid_v = vmin + (np.arange(nv, dtype=float) + 0.5) * cell_v

    covered = np.zeros((nv, nu), dtype=bool)

    for i in range(len(u0)):
        ax, ay = float(u0[i]), float(v0[i])
        bx, by = float(u1[i]), float(v1[i])
        cx, cy = float(u2[i]), float(v2[i])

        # Skip degenerate projected triangles (e.g., vertical walls)
        denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(denom) < 1e-10:
            continue

        tmin_u = min(ax, bx, cx)
        tmax_u = max(ax, bx, cx)
        tmin_v = min(ay, by, cy)
        tmax_v = max(ay, by, cy)

        iu0 = max(0, int(math.floor((tmin_u - umin) / cell_u)))
        iu1 = min(nu - 1, int(math.ceil((tmax_u - umin) / cell_u)))
        iv0 = max(0, int(math.floor((tmin_v - vmin) / cell_v)))
        iv1 = min(nv - 1, int(math.ceil((tmax_v - vmin) / cell_v)))
        if iu0 > iu1 or iv0 > iv1:
            continue

        gu = grid_u[iu0 : iu1 + 1][None, :]
        gv = grid_v[iv0 : iv1 + 1][:, None]

        inv_denom = 1.0 / denom
        w1 = ((by - cy) * (gu - cx) + (cx - bx) * (gv - cy)) * inv_denom
        w2 = ((cy - ay) * (gu - cx) + (ax - cx) * (gv - cy)) * inv_denom
        w3 = 1.0 - w1 - w2

        eps = -1e-6
        inside = (w1 >= eps) & (w2 >= eps) & (w3 >= eps)
        covered[iv0 : iv1 + 1, iu0 : iu1 + 1] |= inside

    return float(np.count_nonzero(covered)) * cell_u * cell_v


def analyze_step(
    step_path: str,
    build_direction: str = "+Z",
    overhang_angle_deg: float = 45.0,
) -> dict:
    if not os.path.isfile(step_path):
        raise FileNotFoundError(f"STEP file not found: {step_path}")

    if build_direction not in BUILD_AXES:
        raise ValueError(
            f"Unsupported build_direction '{build_direction}'. "
            f"Expected one of: {', '.join(BUILD_AXES.keys())}"
        )

    build_axis, u_idx, v_idx, b_idx = BUILD_AXES[build_direction]

    with open(step_path, "rb") as f:
        step_sha256 = hashlib.sha256(f.read()).hexdigest()

    gmsh.initialize()
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add("slm_part")

        gmsh.model.occ.importShapes(step_path)
        gmsh.model.occ.synchronize()

        volumes = gmsh.model.getEntities(3)
        surfaces = gmsh.model.getEntities(2)

        if not volumes:
            raise ValueError(
                f"No 3D solid volumes found in STEP file: {step_path}"
            )

        part_volume_mm3 = float(
            sum(gmsh.model.occ.getMass(3, tag) for _, tag in volumes)
        )
        surface_area_mm2 = float(
            sum(gmsh.model.occ.getMass(2, tag) for _, tag in surfaces)
        )

        if part_volume_mm3 <= 0.0:
            raise ValueError(
                f"Computed non-positive part volume ({part_volume_mm3} mm^3) for {step_path}"
            )

        xmin, ymin, zmin, xmax, ymax, zmax = gmsh.model.getBoundingBox(-1, -1)
        bbox_dims = [
            max(0.0, float(xmax - xmin)),
            max(0.0, float(ymax - ymin)),
            max(0.0, float(zmax - zmin)),
        ]
        bbox_x_mm, bbox_y_mm, bbox_z_mm = bbox_dims

        plate_x_mm = bbox_dims[u_idx]
        plate_y_mm = bbox_dims[v_idx]
        build_height_mm = bbox_dims[b_idx]
        bbox_footprint_mm2 = plate_x_mm * plate_y_mm

        # Face topology summary
        face_types: dict[str, int] = {}
        for _, tag in surfaces:
            ftype = gmsh.model.getType(2, tag)
            face_types[ftype] = face_types.get(ftype, 0) + 1

        # Determine outward topological orientation of each surface relative to its solid
        surface_orient: dict[int, float] = {}
        for _, vol_tag in volumes:
            bnd = gmsh.model.getBoundary(
                [(3, vol_tag)], combined=False, oriented=True
            )
            for dim, signed_tag in bnd:
                if dim == 2:
                    abs_tag = abs(signed_tag)
                    sign = 1.0 if signed_tag > 0 else -1.0
                    # If a surface is shared internally between two adjacent solids, mark 0
                    if abs_tag in surface_orient and surface_orient[abs_tag] != sign:
                        surface_orient[abs_tag] = 0.0
                    else:
                        surface_orient[abs_tag] = sign

        # Coarse curvature-aware 2D surface triangulation for overhang & footprint analysis
        diag = math.sqrt(bbox_x_mm**2 + bbox_y_mm**2 + bbox_z_mm**2)
        min_size = max(0.25, diag / 180.0)
        max_size = max(2.0, diag / 22.0)
        gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 12)
        gmsh.option.setNumber("Mesh.MeshSizeMin", min_size)
        gmsh.option.setNumber("Mesh.MeshSizeMax", max_size)
        gmsh.option.setNumber("Mesh.Algorithm", 6)
        gmsh.model.mesh.generate(2)

        # Build node tag -> XYZ coordinate lookup
        node_tags, node_coords, _ = gmsh.model.mesh.getNodes()
        if len(node_tags) == 0:
            raise ValueError(f"Gmsh produced no surface mesh nodes for {step_path}")

        coords_arr = np.asarray(node_coords, dtype=float).reshape(-1, 3)
        tag_to_idx = {int(t): idx for idx, t in enumerate(node_tags)}

        all_p0: list[np.ndarray] = []
        all_p1: list[np.ndarray] = []
        all_p2: list[np.ndarray] = []
        all_normals: list[np.ndarray] = []
        all_areas: list[np.ndarray] = []

        for _, surf_tag in surfaces:
            orient = surface_orient.get(surf_tag, 1.0)
            if orient == 0.0:
                continue  # Internal shared face between two adjacent volumes

            elem_types, _, elem_node_tags = gmsh.model.mesh.getElements(2, surf_tag)
            tri_nodes_list: list[np.ndarray] = []
            for etype, enodes in zip(elem_types, elem_node_tags):
                if etype == 2 and len(enodes) >= 3:  # 3-node triangle
                    tri_nodes_list.append(np.asarray(enodes, dtype=np.int64).reshape(-1, 3))
            if not tri_nodes_list:
                continue

            tri_tags = np.vstack(tri_nodes_list)
            idx0 = np.fromiter((tag_to_idx[int(t)] for t in tri_tags[:, 0]), dtype=np.int64)
            idx1 = np.fromiter((tag_to_idx[int(t)] for t in tri_tags[:, 1]), dtype=np.int64)
            idx2 = np.fromiter((tag_to_idx[int(t)] for t in tri_tags[:, 2]), dtype=np.int64)

            p0 = coords_arr[idx0]
            p1 = coords_arr[idx1]
            p2 = coords_arr[idx2]

            cross = np.cross(p1 - p0, p2 - p0)
            double_area = np.linalg.norm(cross, axis=1)
            valid = double_area > 1e-12
            if not np.any(valid):
                continue

            p0 = p0[valid]
            p1 = p1[valid]
            p2 = p2[valid]
            cross = cross[valid]
            areas = 0.5 * double_area[valid]
            normals = cross / double_area[valid][:, None]

            # Align mesh triangle winding with exact OpenCASCADE outward normal
            # (Gmsh's OpenCASCADE kernel already applies B-Rep face orientation in getNormal).
            try:
                sample_pt = ((p0[0] + p1[0] + p2[0]) / 3.0).tolist()
                param = gmsh.model.getParametrization(2, surf_tag, sample_pt)
                occ_n = np.asarray(gmsh.model.getNormal(surf_tag, param), dtype=float)
                occ_norm = float(np.linalg.norm(occ_n))
                if occ_norm > 1e-12:
                    occ_n = occ_n / occ_norm
                    if float(np.dot(normals[0], occ_n)) < 0.0:
                        normals = -normals
                        p1, p2 = p2, p1
            except Exception:
                pass

            all_p0.append(p0)
            all_p1.append(p1)
            all_p2.append(p2)
            all_normals.append(normals)
            all_areas.append(areas)

        if not all_p0:
            raise ValueError(f"Gmsh produced no surface triangles for {step_path}")

        p0 = np.vstack(all_p0)
        p1 = np.vstack(all_p1)
        p2 = np.vstack(all_p2)
        normals = np.vstack(all_normals)
        areas = np.concatenate(all_areas)

        # Divergence-theorem outward orientation verification:
        # Signed volume V = (1/3) * sum(dot(centroid, outward_normal) * area) must be > 0.
        centroids = (p0 + p1 + p2) / 3.0
        signed_vol = float(np.sum(np.sum(centroids * normals, axis=1) * areas) / 3.0)
        if signed_vol < 0.0:
            normals = -normals
            signed_vol = -signed_vol

        mesh_surface_area_mm2 = float(np.sum(areas))
        triangle_count = int(len(areas))

        # Height along build axis relative to lowest build-plate contact plane
        all_v_proj = np.concatenate([p0 @ build_axis, p1 @ build_axis, p2 @ build_axis])
        min_b = float(np.min(all_v_proj))
        centroid_heights = (centroids @ build_axis) - min_b

        # Downward-facing normal alignment with build axis:
        # Surface angle from horizontal is < alpha iff dot(n, build_axis) < -cos(alpha).
        n_dot_b = normals @ build_axis
        cos_overhang = math.cos(math.radians(overhang_angle_deg))
        cos_severe = math.cos(math.radians(30.0))
        base_tol_mm = 0.5

        downfacing_mask = n_dot_b < -cos_overhang
        bottom_contact_mask = downfacing_mask & (centroid_heights <= base_tol_mm)
        elevated_overhang_mask = downfacing_mask & (centroid_heights > base_tol_mm)
        severe_overhang_mask = (n_dot_b < -cos_severe) & (centroid_heights > base_tol_mm)

        bottom_contact_area_mm2 = float(np.sum(areas[bottom_contact_mask]))
        overhang_area_mm2 = float(np.sum(areas[elevated_overhang_mask]))
        severe_overhang_area_mm2 = float(np.sum(areas[severe_overhang_mask]))
        total_downfacing_area_mm2 = float(np.sum(areas[downfacing_mask]))

        if np.any(elevated_overhang_mask):
            ov_areas = areas[elevated_overhang_mask]
            ov_heights = centroid_heights[elevated_overhang_mask]
            ov_proj_areas = ov_areas * (-n_dot_b[elevated_overhang_mask])
            overhang_projected_area_mm2 = float(np.sum(ov_proj_areas))
            mean_overhang_height_mm = float(np.sum(ov_areas * ov_heights) / np.sum(ov_areas))
            raw_support_shadow_volume_mm3 = float(np.sum(ov_proj_areas * ov_heights))
        else:
            overhang_projected_area_mm2 = 0.0
            mean_overhang_height_mm = 0.0
            raw_support_shadow_volume_mm3 = 0.0

        projected_footprint_mm2 = compute_projected_footprint_mm2(
            p0, p1, p2, u_idx, v_idx, grid_res=200
        )

        overhang_ratio = (
            overhang_area_mm2 / mesh_surface_area_mm2
            if mesh_surface_area_mm2 > 0.0
            else 0.0
        )

        gmsh_version = getattr(gmsh, "__version__", "unknown")

        return {
            "stepPath": step_path,
            "stepSha256": step_sha256,
            "gmshVersion": gmsh_version,
            "buildDirection": build_direction,
            "overhangAngleDeg": overhang_angle_deg,
            "solidCount": len(volumes),
            "partVolumeMm3": part_volume_mm3,
            "meshSignedVolumeMm3": signed_vol,
            "surfaceAreaMm2": surface_area_mm2,
            "meshSurfaceAreaMm2": mesh_surface_area_mm2,
            "triangleCount": triangle_count,
            "bboxMm": {
                "x": bbox_x_mm,
                "y": bbox_y_mm,
                "z": bbox_z_mm,
            },
            "plateFootprintMm": {
                "x": plate_x_mm,
                "y": plate_y_mm,
            },
            "buildHeightMm": build_height_mm,
            "bboxFootprintMm2": bbox_footprint_mm2,
            "projectedFootprintMm2": projected_footprint_mm2,
            "bottomContactAreaMm2": bottom_contact_area_mm2,
            "overhangAreaMm2": overhang_area_mm2,
            "severeOverhangAreaMm2": severe_overhang_area_mm2,
            "totalDownfacingAreaMm2": total_downfacing_area_mm2,
            "overhangProjectedAreaMm2": overhang_projected_area_mm2,
            "meanOverhangHeightMm": mean_overhang_height_mm,
            "rawSupportShadowVolumeMm3": raw_support_shadow_volume_mm3,
            "overhangRatio": overhang_ratio,
            "faces": {
                "total": len(surfaces),
                "byType": face_types,
            },
        }
    finally:
        gmsh.finalize()


def main() -> int:
    if len(sys.argv) < 2:
        sys.stderr.write(
            "Usage: analyze_step.py <step_path> [build_direction] [overhang_angle_deg]\n"
        )
        return 2

    step_path = sys.argv[1]
    build_direction = sys.argv[2] if len(sys.argv) >= 3 else "+Z"
    overhang_angle_deg = float(sys.argv[3]) if len(sys.argv) >= 4 else 45.0

    try:
        result = analyze_step(step_path, build_direction, overhang_angle_deg)
        sys.stdout.write(json.dumps(result))
        return 0
    except Exception as exc:
        sys.stderr.write(f"STEP analysis error: {exc}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
