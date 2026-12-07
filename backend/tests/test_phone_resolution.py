import os
import sys
import unittest
from unittest.mock import AsyncMock, patch
from bson import ObjectId

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.services.phone_resolution_service import (
    PhoneResolutionService,
    WebsitePhoneDiscoverer,
    is_plausible_phone_string,
    validate_and_clean_phone,
)
from app.models.lead import _phone_digits
from backend.tests.test_search_cache_and_autoresume import _InMemoryDB


class TestPhoneResolution(unittest.IsolatedAsyncioTestCase):
    def test_rejects_css_garbage_and_accepts_valid_formats(self):
        css_garbage = ".875rem}.text-lg{font-size:1.125rem}.leading-7{line-height:1.75rem}.mx-auto{margin-left:auto"
        self.assertFalse(is_plausible_phone_string(css_garbage))
        self.assertIsNone(validate_and_clean_phone(css_garbage, default_country="IN"))
        self.assertIsNone(_phone_digits(css_garbage))

        self.assertFalse(is_plausible_phone_string("0000000000"))
        self.assertFalse(is_plausible_phone_string("1234567890"))
        self.assertFalse(is_plausible_phone_string("font-size:14px;"))
        self.assertFalse(is_plausible_phone_string("12345"))

        # Valid international and domestic formats
        for valid in [
            "+91 98765 43210",
            "(415) 555-2671",
            "093747 61306",
            "+44 20 7946 0958",
            "415.555.2671",
        ]:
            self.assertTrue(is_plausible_phone_string(valid), f"Should accept {valid}")
            self.assertIsNotNone(_phone_digits(valid), f"_phone_digits should accept {valid}")

    def test_html_extraction_ignores_style_and_picks_tel_link(self):
        html = """
        <html>
          <head><style>.text-lg{font-size:1.125rem}.leading-7{line-height:1.75rem}</style></head>
          <body>
            <footer>
              <a href="tel:+919825012345">Call Us</a>
            </footer>
          </body>
        </html>
        """
        discoverer = WebsitePhoneDiscoverer()
        candidates = discoverer._extract_candidates_from_html(
            html, "https://nepratours.com/contact-us", default_country="IN"
        )
        phones = [p for _, p in candidates]
        self.assertIn("+919825012345", phones)
        self.assertNotIn("11257175", phones)

    async def test_existing_leads_batch_cleans_garbage_and_discovers_from_website(self):
        db = _InMemoryDB()
        lead_garbage_id = ObjectId()
        lead_no_site_id = ObjectId()
        lead_manual_id = ObjectId()

        await db["leads"].insert_one({
            "_id": lead_garbage_id,
            "name": "Nepra Tours & Travels",
            "phone": ".875rem}.text-lg{font-size:1.125rem}.leading-7{line-height:1.75rem}",
            "website": "https://nepratours.com/",
            "country": "India",
        })
        await db["leads"].insert_one({
            "_id": lead_no_site_id,
            "name": "No Website Lead",
            "phone": "123",
            "website": None,
        })
        await db["leads"].insert_one({
            "_id": lead_manual_id,
            "name": "Manually Verified Lead",
            "phone": "+919999988888",
            "phone_manually_edited": True,
        })

        svc = PhoneResolutionService()
        with patch.object(svc.discoverer, "discover_phone", new=AsyncMock(return_value="+919825012345")):
            stats = await svc.process_existing_leads_batch(db, batch_size=10, max_batches=1)

        self.assertEqual(stats["resolved"], 1)
        self.assertEqual(stats["marked_missing"], 1)

        fixed = await db["leads"].find_one({"_id": lead_garbage_id})
        self.assertEqual(fixed["phone"], "+919825012345")
        self.assertEqual(fixed["phone_status"], "VALID")

        missing = await db["leads"].find_one({"_id": lead_no_site_id})
        self.assertIsNone(missing["phone"])
        self.assertEqual(missing["phone_status"], "Phone Missing")

        manual = await db["leads"].find_one({"_id": lead_manual_id})
        self.assertEqual(manual["phone"], "+919999988888")


if __name__ == "__main__":
    unittest.main()
