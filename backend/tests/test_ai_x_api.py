import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import admin_users, ai_x
from app.core.config import settings
from app.core.datetime_utils import parse_safe_utc_datetime
from app.core.exceptions import add_exception_handlers
from app.core.security import create_access_token, get_password_hash
from app.db.database import get_db
from app.services.ai_x_api_service import hash_api_key, reset_ai_x_rate_limiter


class _FakeCursor:
    def __init__(self, docs: List[Dict[str, Any]]):
        self._docs = list(docs)

    def sort(self, field: str, direction: int):
        self._docs.sort(
            key=lambda d: str(d.get(field) or ""),
            reverse=(direction == -1),
        )
        return self

    def skip(self, n: int):
        self._docs = self._docs[n:]
        return self

    def limit(self, n: int):
        self._docs = self._docs[:n]
        return self

    def __aiter__(self):
        self._iter_idx = 0
        return self

    async def __anext__(self):
        if self._iter_idx >= len(self._docs):
            raise StopAsyncIteration
        item = self._docs[self._iter_idx]
        self._iter_idx += 1
        return item

    async def to_list(self, length: Optional[int] = None):
        if length is None:
            return list(self._docs)
        return list(self._docs[:length])


class _FakeCollection:
    def __init__(self, initial: Optional[List[Dict[str, Any]]] = None):
        self.docs: List[Dict[str, Any]] = list(initial or [])

    @staticmethod
    def _get_nested(doc: Dict[str, Any], dotted_key: str) -> Any:
        if "." not in dotted_key:
            return doc.get(dotted_key)
        cur: Any = doc
        for part in dotted_key.split("."):
            if isinstance(cur, dict):
                cur = cur.get(part)
            else:
                return None
        return cur

    @staticmethod
    def _match_condition(val: Any, cond: Any) -> bool:
        if isinstance(cond, re.Pattern):
            return bool(cond.search(str(val or "")))
        if isinstance(cond, dict):
            if "$regex" in cond:
                flags = re.IGNORECASE if "i" in str(cond.get("$options", "")).lower() else 0
                if not re.search(cond["$regex"], str(val or ""), flags):
                    return False
            if "$not" in cond:
                if _FakeCollection._match_condition(val, cond["$not"]):
                    return False
            if "$ne" in cond and val == cond["$ne"]:
                return False
            if "$in" in cond and val not in cond["$in"]:
                return False
            if "$nin" in cond:
                for item in cond["$nin"]:
                    if isinstance(item, re.Pattern):
                        if item.search(str(val or "")):
                            return False
                    elif val == item:
                        return False
            if "$gt" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$gt"]) or cond["$gt"]
                if v_cmp is None or not (v_cmp > c_cmp):
                    return False
            if "$gte" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$gte"]) or cond["$gte"]
                if v_cmp is None or v_cmp < c_cmp:
                    return False
            if "$lt" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$lt"]) or cond["$lt"]
                if v_cmp is None or not (v_cmp < c_cmp):
                    return False
            if "$lte" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$lte"]) or cond["$lte"]
                if v_cmp is None or v_cmp > c_cmp:
                    return False
            if "$exists" in cond:
                exists = val is not None
                if bool(cond["$exists"]) != exists:
                    return False
            return True
        return val == cond

    @classmethod
    def _matches(cls, doc: Dict[str, Any], query: Optional[Dict[str, Any]]) -> bool:
        if not query:
            return True
        for k, v in query.items():
            if k == "$or":
                if not any(cls._matches(doc, sub) for sub in v):
                    return False
            elif k == "$and":
                if not all(cls._matches(doc, sub) for sub in v):
                    return False
            else:
                val = cls._get_nested(doc, k)
                if not cls._match_condition(val, v):
                    return False
        return True

    def find(self, query: Optional[Dict[str, Any]] = None, _proj: Any = None):
        matched = [dict(d) for d in self.docs if self._matches(d, query)]
        return _FakeCursor(matched)

    async def find_one(self, query: Optional[Dict[str, Any]] = None, _proj: Any = None, sort: Any = None):
        matched = [dict(d) for d in self.docs if self._matches(d, query)]
        if not matched:
            return None
        if sort:
            field, direction = sort[0]
            matched.sort(key=lambda d: str(d.get(field) or ""), reverse=(direction == -1))
        return matched[0]

    async def count_documents(self, query: Optional[Dict[str, Any]] = None) -> int:
        return sum(1 for d in self.docs if self._matches(d, query))

    async def insert_one(self, doc: Dict[str, Any]):
        d = dict(doc)
        d.setdefault("_id", ObjectId())
        self.docs.append(d)
        return type("InsertRes", (), {"inserted_id": d["_id"]})()

    async def update_one(self, query: Dict[str, Any], update: Dict[str, Any], upsert: bool = False):
        for d in self.docs:
            if self._matches(d, query):
                for k, v in update.get("$set", {}).items():
                    d[k] = v
                for k, v in update.get("$inc", {}).items():
                    d[k] = int(d.get(k) or 0) + int(v)
                return type("UpdateRes", (), {"modified_count": 1, "matched_count": 1})()
        if upsert:
            new_doc = {k: v for k, v in query.items() if not k.startswith("$") and not isinstance(v, dict)}
            new_doc.setdefault("_id", ObjectId())
            for k, v in update.get("$set", {}).items():
                new_doc[k] = v
            self.docs.append(new_doc)
            return type("UpdateRes", (), {"modified_count": 1, "matched_count": 1})()
        return type("UpdateRes", (), {"modified_count": 0, "matched_count": 0})()

    async def update_many(self, query: Dict[str, Any], update: Dict[str, Any]):
        count = 0
        for d in self.docs:
            if self._matches(d, query):
                for k, v in update.get("$set", {}).items():
                    d[k] = v
                for k, v in update.get("$inc", {}).items():
                    d[k] = int(d.get(k) or 0) + int(v)
                count += 1
        return type("UpdateRes", (), {"modified_count": count, "matched_count": count})()

    async def delete_one(self, query: Dict[str, Any]):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                self.docs.pop(idx)
                return type("DelRes", (), {"deleted_count": 1})()
        return type("DelRes", (), {"deleted_count": 0})()

    async def delete_many(self, query: Dict[str, Any]):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not self._matches(d, query)]
        return type("DelRes", (), {"deleted_count": before - len(self.docs)})()


class _FakeDB:
    def __init__(self):
        self.collections: Dict[str, _FakeCollection] = {}

    def __getitem__(self, name: str) -> _FakeCollection:
        if name not in self.collections:
            self.collections[name] = _FakeCollection()
        return self.collections[name]


def _setup_test_env():
    reset_ai_x_rate_limiter()
    fake_db = _FakeDB()
    test_app = FastAPI()
    add_exception_handlers(test_app)
    test_app.include_router(admin_users.router, prefix="/api/v1/admin/users")
    test_app.include_router(ai_x.router, prefix="/api/v1/ai-x")
    test_app.dependency_overrides[get_db] = lambda: fake_db

    now = datetime.now(timezone.utc)
    super_admin_id = ObjectId()
    owner_t1_id = ObjectId()
    user_a_id = ObjectId()
    user_b_id = ObjectId()
    suspended_user_id = ObjectId()

    fake_db["admins"].docs.append({
        "_id": super_admin_id,
        "email": "platform@optiinfo.com",
        "password_hash": get_password_hash("Admin123!@"),
        "role": "SUPER_ADMIN",
        "is_platform_admin": True,
        "is_active": True,
    })

    fake_db["users"].docs.extend([
        {
            "_id": owner_t1_id,
            "email": "owner@t1.com",
            "full_name": "Tenant 1 Owner",
            "role": "OWNER",
            "account_status": "Enabled",
            "is_active": True,
            "tenant_id": "tenant-1",
            "workspace_id": "tenant-1",
            "hashed_password": "x",
            "created_at": now - timedelta(days=20),
        },
        {
            "_id": user_a_id,
            "email": "alice@t1.com",
            "full_name": "Alice User",
            "role": "USER",
            "account_status": "Enabled",
            "is_active": True,
            "tenant_id": "tenant-1",
            "workspace_id": "tenant-1",
            "hashed_password": "x",
            "created_at": now - timedelta(days=10),
        },
        {
            "_id": user_b_id,
            "email": "bob@t2.com",
            "full_name": "Bob User",
            "role": "USER",
            "account_status": "Enabled",
            "is_active": True,
            "tenant_id": "tenant-2",
            "workspace_id": "tenant-2",
            "hashed_password": "x",
            "created_at": now - timedelta(days=9),
        },
        {
            "_id": suspended_user_id,
            "email": "suspended@t1.com",
            "full_name": "Suspended User",
            "role": "USER",
            "account_status": "Suspended",
            "is_active": False,
            "tenant_id": "tenant-1",
            "workspace_id": "tenant-1",
            "hashed_password": "x",
            "created_at": now - timedelta(days=8),
        },
    ])

    job_id = str(ObjectId())
    fake_db["search_jobs"].docs.append({
        "_id": ObjectId(job_id),
        "user_id": str(user_a_id),
        "keyword": "dental clinic",
    })

    # Seed rich leads for User A, User B, and hidden lead for User A
    fake_db["leads"].docs.extend([
        {
            "_id": ObjectId(),
            "user_id": str(user_a_id),
            "name": "Apex Dental Studio",
            "business_name": "Apex Dental Studio Pvt Ltd",
            "contact_person": "Dr. Priya Sharma",
            "category": "Healthcare",
            "phone": "+919876543210",
            "primary_phone": "+919876543210",
            "phones": ["+919876543210", "9876543210"],  # duplicate in different format
            "website": "https://apexdental.in",
            "address": "101 Link Road, Andheri West, Mumbai",
            "auto_scraped_area": "Andheri West",
            "city": "Mumbai",
            "state": "Maharashtra",
            "country": "India",
            "coordinates": {"latitude": 19.1364, "longitude": 72.8296},
            "contact_discovery": {
                "primary_email": "info@apexdental.in",
                "secondary_phones": ["+919876543211", "+919876543210"],
                "whatsapp_numbers": ["+919876543212"],
            },
            "ai_analysis": {
                "emails": ["info@apexdental.in"],
                "phones": ["+91 98765 43210", "+919876543213"],
                "analysis_status": "Completed",
            },
            "visibility": "visible",
            "created_at": now - timedelta(days=5),
            "updated_at": now - timedelta(hours=2),
        },
        {
            "_id": ObjectId(),
            "user_id": str(user_a_id),
            "source_job_id": job_id,
            "name": "Bright Smile Care",
            "company_name": "Bright Smile Care",
            "category": None,  # should resolve from search_jobs
            "phone": "02226701234",
            "website": None,
            "address": "MG Road, Pune",
            "area": "",  # empty string should normalize to null
            "city": "Pune",
            "state": "Maharashtra",
            "country": "India",
            "coordinates": None,  # no coordinates -> null, never fabricated
            "visibility": "visible",
            "created_at": now - timedelta(days=2),
            "updated_at": now - timedelta(days=2),
        },
        {
            "_id": ObjectId(),
            "user_id": str(user_a_id),
            "name": "Hidden Lead Should Not Export",
            "city": "Delhi",
            "country": "India",
            "visibility": "hidden",
            "created_at": now - timedelta(days=1),
            "updated_at": now - timedelta(days=1),
        },
        {
            "_id": ObjectId(),
            "user_id": str(user_b_id),
            "name": "Bob Private Restaurant",
            "business_name": "Bob Private Restaurant",
            "category": "Restaurant",
            "phone": "+14155550199",
            "email": "chef@bobrestaurant.com",
            "address": "500 Market St",
            "city": "San Francisco",
            "state": "California",
            "country": "USA",
            "latitude": 37.7897,
            "longitude": -122.4014,
            "visibility": "visible",
            "created_at": now - timedelta(days=1),
            "updated_at": now - timedelta(days=1),
        },
    ])

    super_token = create_access_token(
        str(super_admin_id),
        additional_claims={"role": "SUPER_ADMIN", "auth_collection": "admins", "is_platform_admin": True},
    )
    owner_t1_token = create_access_token(
        str(owner_t1_id),
        additional_claims={"role": "OWNER", "auth_collection": "users", "tenant_id": "tenant-1", "is_platform_admin": False},
    )

    client = TestClient(test_app)
    return client, fake_db, {
        "super_token": super_token,
        "owner_t1_token": owner_t1_token,
        "user_a_id": str(user_a_id),
        "user_b_id": str(user_b_id),
        "suspended_user_id": str(suspended_user_id),
        "now": now,
    }


def test_admin_generate_hash_regenerate_and_revoke_flow():
    client, fake_db, ctx = _setup_test_env()
    headers = {"Authorization": f"Bearer {ctx['owner_t1_token']}"}
    uid_a = ctx["user_a_id"]

    # 1. Initially user has no key
    res_init = client.get(f"/api/v1/admin/users/{uid_a}/ai-x-api", headers=headers)
    assert res_init.status_code == 200
    assert res_init.json()["status"] == "not_configured"
    assert res_init.json()["has_key"] is False

    # 2. Generate API key -> returns plaintext key ONCE, stores ONLY SHA-256 hash
    res_gen = client.post(f"/api/v1/admin/users/{uid_a}/ai-x-api/generate", headers=headers)
    assert res_gen.status_code == 200
    body_gen = res_gen.json()
    raw_key_1 = body_gen["api_key"]
    assert raw_key_1.startswith("aix_live_")
    assert body_gen["status"] == "active"

    stored_keys = fake_db["ai_x_api_keys"].docs
    assert len(stored_keys) == 1
    assert stored_keys[0]["api_key_hash"] == hash_api_key(raw_key_1)
    assert "api_key" not in stored_keys[0]
    assert raw_key_1 not in str(stored_keys[0])

    # Generating again while active returns 409 Conflict
    res_dup = client.post(f"/api/v1/admin/users/{uid_a}/ai-x-api/generate", headers=headers)
    assert res_dup.status_code == 409

    # Subsequent GET hides raw plaintext key and exposes masked identifier
    res_after = client.get(f"/api/v1/admin/users/{uid_a}/ai-x-api", headers=headers)
    assert res_after.status_code == 200
    assert "api_key" not in res_after.json()
    assert res_after.json()["key_record"]["masked_key"].startswith(raw_key_1[:16])

    # Users list includes ai_x_api summary column payload
    res_list = client.get("/api/v1/admin/users", headers=headers)
    assert res_list.status_code == 200
    alice_row = next(u for u in res_list.json()["items"] if u["id"] == uid_a)
    assert alice_row["ai_x_api"]["status"] == "active"
    assert alice_row["ai_x_api"]["has_key"] is True

    # 3. Regenerate key -> old key revoked, new key active
    res_regen = client.post(f"/api/v1/admin/users/{uid_a}/ai-x-api/regenerate", headers=headers)
    assert res_regen.status_code == 200
    raw_key_2 = res_regen.json()["api_key"]
    assert raw_key_2 != raw_key_1
    assert len(fake_db["ai_x_api_keys"].docs) == 2
    assert fake_db["ai_x_api_keys"].docs[0]["status"] == "revoked"
    assert fake_db["ai_x_api_keys"].docs[1]["status"] == "active"

    # Old key immediately rejected with 403
    res_old = client.get("/api/v1/ai-x/leads", headers={"Authorization": f"Bearer {raw_key_1}"})
    assert res_old.status_code == 403

    # New key works -> 200
    res_new = client.get("/api/v1/ai-x/leads", headers={"Authorization": f"Bearer {raw_key_2}"})
    assert res_new.status_code == 200

    # 4. Revoke key -> immediately rejected with 403
    res_rev = client.post(f"/api/v1/admin/users/{uid_a}/ai-x-api/revoke", headers=headers)
    assert res_rev.status_code == 200
    assert res_rev.json()["status"] == "revoked"

    res_blocked = client.get("/api/v1/ai-x/leads", headers={"Authorization": f"Bearer {raw_key_2}"})
    assert res_blocked.status_code == 403

    # Cross-tenant admin cannot manage User B's AI_x key
    res_idor = client.post(f"/api/v1/admin/users/{ctx['user_b_id']}/ai-x-api/generate", headers=headers)
    assert res_idor.status_code == 403


def test_ai_x_leads_auth_errors_and_suspended_user():
    client, _, ctx = _setup_test_env()

    # Missing header -> 401
    r1 = client.get("/api/v1/ai-x/leads")
    assert r1.status_code == 401
    assert r1.json()["success"] is False

    # Malformed header -> 401
    r2 = client.get("/api/v1/ai-x/leads", headers={"Authorization": "Basic abcdef1234567890"})
    assert r2.status_code == 401

    # Unknown API key -> 401
    r3 = client.get("/api/v1/ai-x/leads", headers={"Authorization": "Bearer aix_live_nonexistent_invalid_token_12345"})
    assert r3.status_code == 401

    # Suspended user key -> 403
    admin_hdr = {"Authorization": f"Bearer {ctx['owner_t1_token']}"}
    gen = client.post(f"/api/v1/admin/users/{ctx['suspended_user_id']}/ai-x-api/generate", headers=admin_hdr)
    assert gen.status_code == 200
    susp_key = gen.json()["api_key"]
    r4 = client.get("/api/v1/ai-x/leads", headers={"Authorization": f"Bearer {susp_key}"})
    assert r4.status_code == 403


def test_ai_x_leads_isolation_field_mapping_and_deduplication():
    client, fake_db, ctx = _setup_test_env()
    super_hdr = {"Authorization": f"Bearer {ctx['super_token']}"}

    key_a = client.post(f"/api/v1/admin/users/{ctx['user_a_id']}/ai-x-api/generate", headers=super_hdr).json()["api_key"]
    key_b = client.post(f"/api/v1/admin/users/{ctx['user_b_id']}/ai-x-api/generate", headers=super_hdr).json()["api_key"]

    # User A gets ONLY User A's 2 visible leads (hidden lead & Bob's lead excluded)
    res_a = client.get("/api/v1/ai-x/leads?page=1&limit=100", headers={"Authorization": f"Bearer {key_a}"})
    assert res_a.status_code == 200
    payload_a = res_a.json()
    assert payload_a["success"] is True
    assert payload_a["message"] == "Leads fetched successfully"
    assert payload_a["pagination"] == {
        "current_page": 1,
        "per_page": 100,
        "total_records": 2,
        "total_pages": 1,
    }
    names_a = {item["business_name"] for item in payload_a["data"]}
    assert names_a == {"Apex Dental Studio Pvt Ltd", "Bright Smile Care"}

    apex = next(item for item in payload_a["data"] if item["business_name"] == "Apex Dental Studio Pvt Ltd")
    assert apex["user_id"] == ctx["user_a_id"]
    assert apex["name"] == "Dr. Priya Sharma"
    assert apex["category"] == "Healthcare"
    assert apex["primary_phone"] == "+919876543210"
    assert apex["phone"] == "+919876543210"
    # Deduplicated across root, secondary_phones, ai_analysis.phones, and whatsapp_numbers
    assert "+919876543210" in apex["all_phones"]
    assert "+919876543211" in apex["all_phones"]
    assert "+919876543212" in apex["all_phones"]
    assert "+919876543213" in apex["all_phones"]
    assert len(apex["all_phones"]) == 4
    assert apex["phones"] == apex["all_phones"]
    assert apex["email"] == "info@apexdental.in"
    assert apex["whatsapp_number"] == "+919876543212"
    assert apex["website"] == "https://apexdental.in"
    assert apex["area"] == "Andheri West"
    assert apex["city"] == "Mumbai"
    assert apex["state"] == "Maharashtra"
    assert apex["country"] == "India"
    assert apex["latitude"] == 19.1364
    assert apex["longitude"] == 72.8296

    # Bright Smile: missing fields are null, category resolved from search_job, no fake WhatsApp/coords
    bright = next(item for item in payload_a["data"] if item["business_name"] == "Bright Smile Care")
    assert bright["category"] == "Dental Clinic"
    assert bright["email"] is None
    assert bright["whatsapp_number"] is None
    assert bright["website"] is None
    assert bright["area"] is None
    assert bright["latitude"] is None
    assert bright["longitude"] is None

    # User B gets ONLY Bob's lead
    res_b = client.get("/api/v1/ai-x/leads", headers={"Authorization": f"Bearer {key_b}"})
    assert res_b.status_code == 200
    assert res_b.json()["pagination"]["total_records"] == 1
    assert res_b.json()["data"][0]["business_name"] == "Bob Private Restaurant"
    assert res_b.json()["data"][0]["user_id"] == ctx["user_b_id"]

    # Usage log and counter updated accurately for User A
    assert len(fake_db["ai_x_api_usage_logs"].docs) >= 2
    details_a = client.get(f"/api/v1/admin/users/{ctx['user_a_id']}/ai-x-api", headers=super_hdr).json()
    assert details_a["stats"]["total_leads_exported"] == 2
    assert details_a["stats"]["total_requests"] == 1
    assert details_a["stats"]["successful_requests"] == 1


def test_ai_x_pagination_filters_validation_and_rate_limit(monkeypatch):
    client, _, ctx = _setup_test_env()
    super_hdr = {"Authorization": f"Bearer {ctx['super_token']}"}
    key_a = client.post(f"/api/v1/admin/users/{ctx['user_a_id']}/ai-x-api/generate", headers=super_hdr).json()["api_key"]
    hdr = {"Authorization": f"Bearer {key_a}"}

    # Pagination page=1, limit=1 -> total_pages=2
    p1 = client.get("/api/v1/ai-x/leads?page=1&limit=1", headers=hdr)
    assert p1.status_code == 200
    assert len(p1.json()["data"]) == 1
    assert p1.json()["pagination"] == {"current_page": 1, "per_page": 1, "total_records": 2, "total_pages": 2}

    p2 = client.get("/api/v1/ai-x/leads?page=2&limit=1", headers=hdr)
    assert p2.status_code == 200
    assert len(p2.json()["data"]) == 1
    assert p1.json()["data"][0]["id"] != p2.json()["data"][0]["id"]

    # Filter by search (contact person name), city, state, country, category, updated_after
    assert client.get("/api/v1/ai-x/leads?search=Priya", headers=hdr).json()["pagination"]["total_records"] == 1
    assert client.get("/api/v1/ai-x/leads?city=Pune", headers=hdr).json()["pagination"]["total_records"] == 1
    assert client.get("/api/v1/ai-x/leads?state=Maharashtra&country=India", headers=hdr).json()["pagination"]["total_records"] == 2
    assert client.get("/api/v1/ai-x/leads?category=Healthcare", headers=hdr).json()["pagination"]["total_records"] == 1

    cutoff = (ctx["now"] - timedelta(hours=6)).isoformat()
    res_upd = client.get("/api/v1/ai-x/leads", params={"updated_after": cutoff}, headers=hdr)
    assert res_upd.status_code == 200
    assert res_upd.json()["pagination"]["total_records"] == 1
    assert res_upd.json()["data"][0]["business_name"] == "Apex Dental Studio Pvt Ltd"

    # Also support unencoded '+00:00' and Z-suffixed ISO timestamps in query strings
    res_upd_z = client.get(f"/api/v1/ai-x/leads?updated_after={cutoff.replace('+00:00', 'Z')}", headers=hdr)
    assert res_upd_z.status_code == 200
    assert res_upd_z.json()["pagination"]["total_records"] == 1

    # Invalid query params -> 422
    assert client.get("/api/v1/ai-x/leads?date_from=not-a-date", headers=hdr).status_code == 422
    assert client.get("/api/v1/ai-x/leads?limit=9999", headers=hdr).status_code == 422
    assert client.get("/api/v1/ai-x/leads?page=0", headers=hdr).status_code == 422

    # 404 unknown route -> consistent JSON error
    r404 = client.get("/api/v1/ai-x/unknown-endpoint", headers=hdr)
    assert r404.status_code == 404
    assert r404.json()["success"] is False

    # Fetch all leads in one request via ?all=true
    r_all = client.get("/api/v1/ai-x/leads?all=true", headers=hdr)
    assert r_all.status_code == 200
    assert r_all.json()["pagination"] == {"current_page": 1, "per_page": 2, "total_records": 2, "total_pages": 1}
    assert len(r_all.json()["data"]) == 2

    # Rate limit -> 429 after exceeding AI_X_API_RATE_LIMIT_PER_MINUTE
    reset_ai_x_rate_limiter()
    monkeypatch.setattr(settings, "AI_X_API_RATE_LIMIT_PER_MINUTE", 2)
    assert client.get("/api/v1/ai-x/leads", headers=hdr).status_code == 200
    assert client.get("/api/v1/ai-x/leads", headers=hdr).status_code == 200
    r429 = client.get("/api/v1/ai-x/leads", headers=hdr)
    assert r429.status_code == 429
    assert r429.json()["success"] is False
    assert "Retry-After" in r429.headers
