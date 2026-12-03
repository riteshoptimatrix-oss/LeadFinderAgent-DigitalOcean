from app.api.routes.leads import build_lead_filters, build_lifecycle_status_clause


def test_build_lifecycle_status_clause_supports_explicit_and_derived_stages():
    for stage in ("discovered", "enriched", "qualified", "contacted", "excluded"):
        clause = build_lifecycle_status_clause(stage)
        assert "$or" in clause
        assert len(clause["$or"]) == 2
        assert clause["$or"][0]["lifecycle_status"]["$regex"] == f"^{stage}$"

    qualified_clause = build_lifecycle_status_clause("qualified")
    derived_and = qualified_clause["$or"][1]["$and"]
    assert any("ai_score" in str(part) and "lead_score" in str(part) for part in derived_and)


def test_build_lead_filters_preserves_category_and_lifecycle_together():
    query = build_lead_filters(category="IT Company", lifecycle_status="qualified")
    assert "$and" in query
    and_clauses = query["$and"]
    # Both category and lifecycle_status clauses must be preserved in $and
    assert len(and_clauses) == 2
    assert any("category" in str(c) for c in and_clauses)
    assert any("lifecycle_status" in str(c) for c in and_clauses)


def test_export_leads_csv_handles_malformed_nested_fields():
    import asyncio
    from unittest.mock import AsyncMock, MagicMock
    from app.api.routes.leads import export_leads

    async def _run():
        bad_leads = [
            {
                "_id": "507f1f77bcf86cd799439011",
                "name": "Test Export Co",
                "website_information": ["not-a-dict"],
                "job_id": {"unhashable": True},
                "phone": "+919999999999",
            },
            {
                "_id": "507f1f77bcf86cd799439012",
                "name": "Qualified Export Co",
                "ai_score": 80,
                "ai_analysis": {"analysis_status": "Completed", "ai_score": 80},
                "phone": "+919888888888",
            },
        ]

        class Cursor:
            async def to_list(self, length=None):
                return bad_leads

        mock_db = MagicMock()
        mock_db.__getitem__.return_value.find.return_value = Cursor()
        fake_user = MagicMock(id="uid-1", role="ADMIN", email="admin@example.com")

        resp = await export_leads(format="csv", current_user=fake_user, db=mock_db)
        assert resp.status_code == 200
        text = resp.body.decode("utf-8")
        assert "Lead Name" in text
        assert "Test Export Co" in text
        assert "Qualified Export Co" in text
        assert "Qualified" in text

    asyncio.run(_run())
