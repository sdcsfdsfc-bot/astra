import io
import unittest
from xml.etree import ElementTree

from PIL import Image, ImageDraw

from api.figure_extract import extract_lines, polygon_paths, prepare_image, trace_outline


class Figures(unittest.TestCase):
    def setUp(self):
        image = Image.new("RGBA", (420, 240), (255, 255, 255, 0))
        draw = ImageDraw.Draw(image)
        draw.rectangle((25, 45, 145, 120), outline="black", width=4)
        draw.line([(170, 82), (365, 82)], fill="black", width=4)
        draw.polygon([(365, 82), (344, 73), (344, 91)], fill="black")
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        self.crop = buffer.getvalue()

    def test_lines_geometry(self):
        image = prepare_image(self.crop, "image/png")
        self.assertEqual(image.getpixel((0, 0)), (255, 255, 255))
        result = extract_lines(image)
        self.assertTrue(any(node["shape"] == "rectangle" for node in result["nodes"]), result)
        self.assertTrue(any(len(edge["points"]) >= 2 for edge in result["edges"]), result)

    def test_vtracer_produces_editable_outline(self):
        result = trace_outline(prepare_image(self.crop, "image/png"))
        self.assertTrue(result["paths"], result)
        self.assertTrue(all(len(entry["points"]) >= 3 for entry in result["paths"]))

    def test_polygon_keeps_separate_subpaths(self):
        path = ElementTree.Element("path", {
            "d": "M1 2 3 4 L7 8Z m10,10 l1 1 2 1z", "transform": "translate(5, -1)",
        })
        first, second = list(polygon_paths(path))
        self.assertEqual(first, [(6, 1), (8, 3), (12, 7), (6, 1)])
        self.assertEqual(second, [(16, 11), (17, 12), (19, 13), (16, 11)])

    def test_wrong_mime_rejected(self):
        with self.assertRaises(ValueError):
            prepare_image(self.crop, "image/jpeg")
