from build123d import *

# Base plate, upright web, and a horizontal lug with a cross bore.
# The lug hangs out past the web, so it produces real overhangs when built flat.
with BuildPart() as part:
    Box(70, 50, 6, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with Locations((0, -18, 6)):
        Box(70, 8, 40, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with Locations((0, -4, 34)):
        Box(30, 24, 12, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with Locations((0, 0, 40)):
        Cylinder(5, 14, rotation=(90, 0, 0), mode=Mode.SUBTRACT)
    with BuildSketch(Plane.XY.offset(6)):
        with GridLocations(50, 30, 2, 2):
            Circle(3.2)
    extrude(amount=-6, mode=Mode.SUBTRACT)
    fillet(part.edges().filter_by(Axis.Z).group_by(Axis.X)[0], radius=3)
    fillet(part.edges().filter_by(Axis.Z).group_by(Axis.X)[-1], radius=3)
export_step(part.part, "/out/lug-bracket.step")
print(part.part.volume, part.part.bounding_box().size)
