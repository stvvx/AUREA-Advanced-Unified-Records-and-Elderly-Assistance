import unittest

from app import address_profile_fields, _serialize_user


class AddressProfileFieldsTests(unittest.TestCase):
    def test_normalizes_address_specification(self):
        self.assertEqual(
            address_profile_fields({"addressSpecification": "  Blue gate, beside the clinic  "}),
            {"address_specification": "Blue gate, beside the clinic"},
        )

    def test_allows_clearing_address_specification(self):
        self.assertEqual(
            address_profile_fields({"addressSpecification": ""}),
            {"address_specification": None},
        )

    def test_rejects_overlong_specification(self):
        with self.assertRaises(ValueError):
            address_profile_fields({"addressSpecification": "x" * 501})

    def test_serializes_saved_address_and_specification(self):
        user = _serialize_user({
            "address": "12 Sample Street, Pateros",
            "address_specification": "Blue gate",
        })
        self.assertEqual(user["address"], "12 Sample Street, Pateros")
        self.assertEqual(user["addressSpecification"], "Blue gate")


if __name__ == "__main__":
    unittest.main()
