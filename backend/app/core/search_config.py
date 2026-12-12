from pydantic_settings import BaseSettings

class SearchSettings(BaseSettings):
    # Timeouts
    BROWSER_TIMEOUT_MS: int = 18000
    NAVIGATION_TIMEOUT_MS: int = 10000
    ACTION_TIMEOUT_MS: int = 4000
    FEED_WAIT_TIMEOUT_MS: int = 4000
    WORKER_GOTO_TIMEOUT_MS: int = 6500
    WORKER_SELECTOR_TIMEOUT_MS: int = 1200
    
    # Browser Options
    HEADLESS_MODE: bool = True
    CONCURRENCY: int = 1
    EXTRACTION_WORKERS: int = 4
    
    # Scroll Configuration
    # 180ms gives Google Maps XHR enough time to hydrate new cards without false exhaustion
    SCROLL_SPEED_MS: int = 120
    SCROLL_IDLE_WAIT_MS: int = 350
    MAX_NO_NEW_CARDS: int = 3
    # Number of consecutive discovery cycles that return no new unique businesses
    # before the feed is declared genuinely exhausted.
    MAX_CONSECUTIVE_EMPTY_CYCLES: int = 3
    # Number of consecutive cycles during which the feed scroll position does not
    # move (used as a secondary exhaustion signal).
    MIN_UNMOVED_CYCLES: int = 2
    
    # Anti-block / Jitter Configuration
    WORKER_JITTER_MIN_MS: int = 25
    WORKER_JITTER_MAX_MS: int = 80
    QUERY_JITTER_MIN_MS: int = 100
    QUERY_JITTER_MAX_MS: int = 300
    
    # Retry Logic
    MAX_RETRIES: int = 1
    RETRY_DELAY_MS: int = 400

search_config = SearchSettings()
