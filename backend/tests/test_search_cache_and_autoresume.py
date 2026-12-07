import asyncio
import sys
import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from bson import ObjectId

# Ensure backend/ is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.services.search_engine.cache_reuse import (
    SearchCacheReuseService,
    build_search_fingerprint,
    normalize_for_fingerprint,
)
from app.services.search_engine.service import SearchService, recover_interrupted_search_jobs


class _InMemoryCursor:
    def __init__(self, docs):
        self._docs = list(docs)

    def sort(self, field, direction=-1):
        self._docs.sort(key=lambda d: d.get(field) or "", reverse=(direction == -1))
        return self

    def limit(self, n):
        self._docs = self._docs[:n]
        return self

    async def to_list(self, length=None):
        if length is None:
            return list(self._docs)
        return list(self._docs[:length])


class _InMemoryCollection:
    def __init__(self, initial=None):
        self.docs = list(initial or [])

    def _matches(self, doc, query):
        if not query:
            return True
        for k, v in query.items():
            if k == "$or":
                if not any(self._matches(doc, sub) for sub in v):
                    return False
            elif k == "$and":
                if not all(self._matches(doc, sub) for sub in v):
                    return False
            elif isinstance(v, dict):
                val = doc.get(k)
                if "$in" in v:
                    if val not in v["$in"]:
                        return False
                if "$nin" in v:
                    if val in v["$nin"]:
                        return False
                if "$gt" in v:
                    if val is None or not (val > v["$gt"]):
                        return False
                if "$exists" in v:
                    exists = k in doc
                    if exists != v["$exists"]:
                        return False
                if "$regex" in v:
                    import re
                    flags = re.IGNORECASE if "i" in v.get("$options", "") else 0
                    if not isinstance(val, str) or not re.search(v["$regex"], val, flags):
                        return False
            else:
                if doc.get(k) != v:
                    return False
        return True

    def find(self, query=None, projection=None):
        matched = [d for d in self.docs if self._matches(d, query or {})]
        return _InMemoryCursor(matched)

    async def find_one(self, query=None, projection=None):
        for d in self.docs:
            if self._matches(d, query or {}):
                return dict(d)
        return None

    async def count_documents(self, query=None):
        return sum(1 for d in self.docs if self._matches(d, query or {}))

    async def insert_one(self, doc):
        d = dict(doc)
        if "_id" not in d:
            d["_id"] = ObjectId()
        self.docs.append(d)
        res = MagicMock()
        res.inserted_id = d["_id"]
        res.acknowledged = True
        return res

    async def insert_many(self, docs, ordered=True):
        ids = []
        for doc in docs:
            r = await self.insert_one(doc)
            ids.append(r.inserted_id)
        res = MagicMock()
        res.inserted_ids = ids
        return res

    async def update_one(self, query, update, upsert=False):
        target = None
        for d in self.docs:
            if self._matches(d, query):
                target = d
                break
        if target is None and upsert:
            target = {"_id": ObjectId()}
            for k, v in query.items():
                if not k.startswith("$"):
                    target[k] = v
            self.docs.append(target)
            if "$setOnInsert" in update:
                for k, v in update["$setOnInsert"].items():
                    target.setdefault(k, v)
        if target is not None:
            if "$set" in update:
                for k, v in update["$set"].items():
                    target[k] = v
            if "$inc" in update:
                for k, v in update["$inc"].items():
                    target[k] = (target.get(k) or 0) + v
            if "$addToSet" in update:
                for k, v in update["$addToSet"].items():
                    arr = target.setdefault(k, [])
                    if v not in arr:
                        arr.append(v)
            if "$push" in update:
                for k, v in update["$push"].items():
                    target.setdefault(k, []).append(v)
        res = MagicMock()
        res.modified_count = 1 if target is not None else 0
        return res

    async def find_one_and_update(self, query, update):
        for d in self.docs:
            if self._matches(d, query):
                if "$set" in update:
                    for k, v in update["$set"].items():
                        d[k] = v
                return dict(d)
        return None


class _InMemoryDB:
    def __init__(self):
        self.collections = {
            "search_jobs": _InMemoryCollection(),
            "leads": _InMemoryCollection(),
            "search_cache": _InMemoryCollection(),
        }

    def __getitem__(self, name):
        return self.collections.setdefault(name, _InMemoryCollection())


class TestSearchCacheAndAutoResume(unittest.IsolatedAsyncioTestCase):
    def test_normalization_and_fingerprints(self):
        fp1 = build_search_fingerprint(
            "Travel Agency", city="Bhuj", state="Gujarat", country="India"
        )
        fp2 = build_search_fingerprint(
            "  travel   agency ", city="bhuj,", state="  GUJARAT ", country="india"
        )
        fp_diff_loc = build_search_fingerprint(
            "Travel Agency", city="Ahmedabad", state="Gujarat", country="India"
        )
        fp_diff_kw = build_search_fingerprint(
            "Hotels", city="Bhuj", state="Gujarat", country="India"
        )
        self.assertEqual(fp1, fp2)
        self.assertNotEqual(fp1, fp_diff_loc)
        self.assertNotEqual(fp1, fp_diff_kw)
        self.assertEqual(normalize_for_fingerprint("Bhuj, Kutch"), "bhuj kutch")

    async def test_cache_reuse_for_new_user_and_legacy_fallback(self):
        db = _InMemoryDB()
        job_a_id = str(ObjectId())
        job_b_id = str(ObjectId())

        # User A's existing completed job + leads (pre-cache legacy data)
        await db["search_jobs"].insert_one({
            "_id": ObjectId(job_a_id),
            "keyword": "Travel Agency",
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "status": "COMPLETED",
            "user_id": "user_a",
            "created_at": datetime.now(timezone.utc),
        })
        for i in range(3):
            await db["leads"].insert_one({
                "_id": ObjectId(),
                "source_job_id": job_a_id,
                "user_id": "user_a",
                "name": f"Kutch Travels {i}",
                "search_keyword": "Travel Agency",
                "city": "Bhuj",
                "state": "Gujarat",
                "country": "India",
                "phone": f"+91987654321{i}",
                "phone_digits": f"91987654321{i}",
                "fingerprint": f"fp_{i}",
                "created_at": datetime.now(timezone.utc),
            })

        # User B's new job
        await db["search_jobs"].insert_one({
            "_id": ObjectId(job_b_id),
            "keyword": "travel  agency",
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "status": "QUEUED",
            "user_id": "user_b",
            "created_at": datetime.now(timezone.utc),
        })

        service = SearchCacheReuseService()
        with patch("app.services.search_engine.cache_reuse.get_db", return_value=db), \
             patch("app.services.search_engine.progress.get_db", return_value=db), \
             patch("app.services.search_engine.service.SearchService._bill_saved_leads", new=AsyncMock()):
            res = await service.try_reuse_existing_results(
                job_id=job_b_id,
                keyword="travel  agency",
                city="Bhuj",
                state="Gujarat",
                country="India",
                limit=3,
                user_id="user_b",
            )

        self.assertTrue(res["cache_hit"])
        self.assertTrue(res["full_hit"])
        self.assertEqual(res["cloned_count"], 3)

        # User B's job is COMPLETED and leads belong to User B + job_b_id
        job_b = await db["search_jobs"].find_one({"_id": ObjectId(job_b_id)})
        self.assertEqual(job_b["status"], "COMPLETED")
        self.assertTrue(job_b["cache_hit"])
        user_b_leads = await db["leads"].count_documents({"user_id": "user_b", "source_job_id": job_b_id})
        self.assertEqual(user_b_leads, 3)

        # search_cache was backfilled for O(1) future lookups
        cache_docs = await db["search_cache"].count_documents({})
        self.assertEqual(cache_docs, 1)

    async def test_expired_cache_is_not_reused(self):
        db = _InMemoryDB()
        fp = build_search_fingerprint("Travel Agency", city="Bhuj", state="Gujarat", country="India")
        await db["search_cache"].insert_one({
            "search_fingerprint": fp,
            "status": "COMPLETED",
            "expires_at": datetime.now(timezone.utc) - timedelta(days=1),
            "lead_ids": [str(ObjectId())],
        })
        service = SearchCacheReuseService()
        with patch("app.services.search_engine.cache_reuse.get_db", return_value=db):
            res = await service.try_reuse_existing_results(
                job_id=str(ObjectId()),
                keyword="Travel Agency",
                city="Bhuj",
                state="Gujarat",
                country="India",
                limit=10,
                user_id="user_c",
            )
        self.assertFalse(res["cache_hit"])

    async def test_worker_lock_and_auto_resume_bounds(self):
        db = _InMemoryDB()
        job_id = str(ObjectId())
        await db["search_jobs"].insert_one({
            "_id": ObjectId(job_id),
            "status": "RUNNING",
            "auto_resume": True,
            "auto_resume_attempts": 0,
            "max_auto_resume_attempts": 2,
        })

        svc = SearchService()
        with patch("app.db.database.get_db", return_value=db):
            c1 = await svc._claim_job_worker(job_id, "worker-1")
            c2 = await svc._claim_job_worker(job_id, "worker-2")
            self.assertTrue(c1)
            self.assertFalse(c2)
            await svc._release_job_worker(job_id, "worker-1")
            c3 = await svc._claim_job_worker(job_id, "worker-2")
            self.assertTrue(c3)

        # Auto-resume stops at max_attempts (no infinite loop)
        with patch("app.db.database.get_db", return_value=db), \
             patch("app.services.search_engine.progress.get_db", return_value=db):
            resumed_ok = await svc._try_auto_resume(
                job_id=job_id, keyword="Travel Agency", area="", city="Bhuj",
                state="Gujarat", country="India", limit=50, provider="Google Maps",
                user_id="user_a", exhaustive=False, grid_size=3, target_cap="ALL",
                auto_resume=True, resume_attempt=0, current_saved=10,
            )
            self.assertTrue(resumed_ok)

            resumed_maxed = await svc._try_auto_resume(
                job_id=job_id, keyword="Travel Agency", area="", city="Bhuj",
                state="Gujarat", country="India", limit=50, provider="Google Maps",
                user_id="user_a", exhaustive=False, grid_size=3, target_cap="ALL",
                auto_resume=True, resume_attempt=2, current_saved=10,
            )
            self.assertFalse(resumed_maxed)

    async def test_startup_recovery_resumes_auto_resume_jobs(self):
        db = _InMemoryDB()
        j1 = ObjectId()
        j2 = ObjectId()
        await db["search_jobs"].insert_one({
            "_id": j1, "status": "RUNNING", "auto_resume": True, "keyword": "Travel Agency", "limit": 50
        })
        await db["search_jobs"].insert_one({
            "_id": j2, "status": "RUNNING", "auto_resume": False, "keyword": "Hotels", "limit": 50
        })

        with patch("app.services.search_engine.queue.search_queue.enqueue", new=AsyncMock()) as mock_enq:
            await recover_interrupted_search_jobs(db)
            self.assertEqual(mock_enq.await_count, 1)

        doc1 = await db["search_jobs"].find_one({"_id": j1})
        doc2 = await db["search_jobs"].find_one({"_id": j2})
        self.assertEqual(doc1["status"], "QUEUED")
        self.assertEqual(doc2["status"], "FAILED")

    def test_user_scoped_storage_fingerprint_prevents_cross_user_duplicates(self):
        from app.services.search_engine.storage import Storage
        s = Storage()
        data = {"name": "Kutch Travels", "address": "Bhuj", "phone_digits": "919876543210"}
        fp_a = s._generate_fingerprint(data, user_id="user_a")
        fp_b = s._generate_fingerprint(data, user_id="user_b")
        self.assertNotEqual(fp_a, fp_b)


if __name__ == "__main__":
    unittest.main()
