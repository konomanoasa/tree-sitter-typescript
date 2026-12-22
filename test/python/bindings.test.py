import unittest
from importlib.resources import files
from types import CapsuleType

import tree_sitter_typescript as grammar

from tree_sitter import Language, Parser, Query, QueryCursor


class BindingsTest(unittest.TestCase):
    def test_typed_declaration_exposes_its_tree_and_type_capture(self):
        capsule = grammar.language()
        self.assertIsInstance(capsule, CapsuleType)
        language = Language(capsule)
        self.assertEqual(language.name, "typescript")
        source = b"export const item: Box = value;"
        root = Parser(language).parse(source).root_node
        self.assertFalse(root.has_error)
        self.assertEqual((root.type, root.text), ("source_file", source))
        query = Query(language, grammar.HIGHLIGHTS_QUERY)
        captures = QueryCursor(query).captures(root)
        self.assertEqual([node.text for node in captures["type"]], [b"Box"])

    def test_package_contains_python_type_files(self):
        package = files(grammar)
        for filename in ("binding.pyi", "py.typed"):
            with self.subTest(filename=filename):
                self.assertTrue(package.joinpath(filename).is_file())


if __name__ == "__main__":
    unittest.main()
