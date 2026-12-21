"""
AI_x API Lead Export & Integration System — MongoDB Migration Script

Creates collections (`ai_x_api_keys`, `ai_x_api_usage_logs`) if missing and
applies all required unique and query indexes idempotently.

Usage (from backend/):
    python scripts/migrate_ai_x_api.py
"""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from motor.motor_asyncio import AsyncIOMotorClient
from app.core.config import settings
from app.db.init_db import ensure_ai_x_api_indexes


async def run_migration() -> None:
    print("=" * 72)
    print("AI_x API Migration: Collections & Indexes")
    print("=" * 72)
    client = AsyncIOMotorClient(settings.MONGODB_URL, serverSelectionTimeoutMS=8000)
    try:
        await client.admin.command("ping")
        db = client[settings.DATABASE_NAME]
        existing_collections = await db.list_collection_names()

        for coll_name in ("ai_x_api_keys", "ai_x_api_usage_logs"):
            if coll_name not in existing_collections:
                await db.create_collection(coll_name)
                print(f"[CREATED] Collection '{coll_name}'")
            else:
                print(f"[EXISTS]  Collection '{coll_name}'")

        await ensure_ai_x_api_indexes(db)

        for coll_name in ("ai_x_api_keys", "ai_x_api_usage_logs"):
            indexes = await db[coll_name].list_indexes().to_list(length=None)
            print(f"\nIndexes on '{coll_name}':")
            for idx in indexes:
                print(f"  - {idx.get('name')}: {dict(idx.get('key', {}))}")

        print("\nMigration completed successfully.")
    finally:
        client.close()


if __name__ == "__main__":
    asyncio.run(run_migration())
