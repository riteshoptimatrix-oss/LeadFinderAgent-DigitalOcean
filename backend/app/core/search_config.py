from pydantic_settings import BaseSettings

class SearchSettings(BaseSettings):
    # Timeouts
    BROWSER_TIMEOUT_MS: int = 20000
    NAVIGATION_TIMEOUT_MS: int = 20000
    ACTION_TIMEOUT_MS: int = 8000
    FEED_WAIT_TIMEOUT_MS: int = 10000
    WORKER_GOTO_TIMEOUT_MS: int = 8000
    WORKER_SELECTOR_TIMEOUT_MS: int = 3000
    
    # Browser Options
    HEADLESS_MODE: bool = True
    CONCURRENCY: int = 1
    EXTRACTION_WORKERS: int = 10
    
    # Scroll Configuration
    SCROLL_SPEED_MS: int = 100
    MAX_NO_NEW_CARDS: int = 4
    # Number of consecutive discovery cycles that return no new unique businesses
    # before the feed is declared genuinely exhausted.
    MAX_CONSECUTIVE_EMPTY_CYCLES: int = 3
    # Number of consecutive cycles during which the feed scroll position does not
    # move (used as a secondary exhaustion signal).
    MIN_UNMOVED_CYCLES: int = 2
    
    # Retry Logic
    MAX_RETRIES: int = 2
    RETRY_DELAY_MS: int = 1000

search_config = SearchSettings()
