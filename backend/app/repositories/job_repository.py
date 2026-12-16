from typing import Any
from datetime import datetime, timezone
from bson import ObjectId
from app.repositories.base_repository import BaseRepository
from app.core.logger import logger


class JobRepository(BaseRepository):
    """Repository for updating search_jobs aggregate statistics."""

    def __init__(self, db: Any = None):
        super().__init__(db)

    async def recalculate_stats(self, job_id: str) -> None:
        """Recalculate lead counts on a search_jobs document from persisted leads."""
        if not job_id:
            return
        try:
            job_id_str = str(job_id)
            lead_filter = {
                "$or": [
                    {"search_job_id": job_id_str},
                    {"search_session_id": job_id_str},
                ]
            }
            total_leads = await self.db["leads"].count_documents(lead_filter)

            job_query = (
                {"_id": ObjectId(job_id_str)}
                if ObjectId.is_valid(job_id_str)
                else {"job_id": job_id_str}
            )
            await self.db["search_jobs"].update_one(
                job_query,
                {
                    "$set": {
                        "total_results": total_leads,
                        "leads_count": total_leads,
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        except Exception as e:
            logger.warning(f"[JobRepository] Failed to recalculate stats for job {job_id}: {e}")
