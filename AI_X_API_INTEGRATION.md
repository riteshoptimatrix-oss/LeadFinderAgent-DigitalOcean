# AI_x API – Lead Export & Integration Guide

Connect external applications, CRMs, or interactive map dashboards securely to a specific user's leads in **Lead Finder Agent** using per-user Bearer API keys.

---

## Table of Contents
1. [How Admins Generate & Manage API Keys](#1-how-admins-generate--manage-api-keys)
2. [Authentication](#2-authentication)
3. [Endpoint Reference](#3-endpoint-reference)
4. [Pagination & Filtering](#4-pagination--filtering)
5. [Response Schema & Missing Data Handling](#5-response-schema--missing-data-handling)
6. [Error Handling](#6-error-handling)
7. [Rate Limiting](#7-rate-limiting)
8. [cURL Examples](#8-curl-examples)
9. [Backend Integration Examples](#9-backend-integration-examples)
   - [JavaScript / Node.js](#javascript--nodejs)
   - [PHP / Laravel](#php--laravel)
   - [Python](#python)
10. [Map Integration Compatibility](#10-map-integration-compatibility)

---

## 1. How Admins Generate & Manage API Keys

Each API key is strictly bound to a single user account and grants read-only export access **only** to that user's visible leads.

1. Sign in to the Lead Finder Agent dashboard as an **Admin**, **Owner**, or **Super Admin**.
2. Navigate to **Admin → User Management** (`/dashboard/admin/users`).
3. Locate the target user row and click the **AI_x API** column button (or open the row `⋮` menu → **AI_x API Key**).
4. In the **AI_x API Management** modal:
   - Click **Generate API** to create a cryptographically secure key (`aix_live_...`).
   - **Important:** Only the SHA-256 hash is stored in MongoDB. The full plaintext API key is displayed **only once** at generation/regeneration time. Click **Copy API Key** immediately and store it securely in your target project's environment variables (e.g., `AI_X_API_KEY`).
   - You can also inspect **Created At**, **Last Used At**, **Total Leads Exported**, **Total Requests**, and **Recent API Usage Logs**.
   - **Regenerate API Key:** Immediately revokes the previous active key and issues a brand-new key.
   - **Revoke API:** Immediately disables the active key (`HTTP 403` on subsequent requests).

---

## 2. Authentication

Send the user's API key on every request using the HTTP `Authorization` header:

```http
Authorization: Bearer YOUR_API_KEY
Accept: application/json
```

* Never expose the API key in frontend browser bundles, client-side JavaScript, or public repositories.
* Call the AI_x API from your external backend server or scheduled sync worker.

---

## 3. Endpoint Reference

```http
GET /api/v1/ai-x/leads
```

Full URL example:

```text
https://YOUR-DOMAIN.com/api/v1/ai-x/leads
```

### Query Parameters

| Parameter | Type | Default | Constraints | Description |
| :--- | :--- | :--- | :--- | :--- |
| `page` | integer | `1` | `>= 1` | 1-based page index |
| `limit` | integer | `100` | `1` to `500` | Records returned per page |
| `all` | boolean | `false` | `true` / `false` | When `true`, returns **all** matching leads for that user in a single response (ignores `page`/`limit`) |
| `search` | string | `null` | max 200 chars | Case-insensitive match on business name or contact person name |
| `category` | string | `null` | max 200 chars | Case-insensitive filter by business category / industry |
| `city` | string | `null` | max 150 chars | Case-insensitive filter by city / district |
| `state` | string | `null` | max 150 chars | Case-insensitive filter by state / region |
| `country` | string | `null` | max 150 chars | Case-insensitive filter by country |
| `date_from` | string | `null` | `YYYY-MM-DD` or ISO-8601 | Filter leads created on/after timestamp |
| `date_to` | string | `null` | `YYYY-MM-DD` or ISO-8601 | Filter leads created on/before timestamp |
| `updated_after` | string | `null` | `YYYY-MM-DD` or ISO-8601 | Incremental sync: fetch leads updated strictly after this UTC timestamp |

---

## 4. Pagination & Filtering

Responses include a `pagination` object:

```json
"pagination": {
  "current_page": 1,
  "per_page": 100,
  "total_records": 500,
  "total_pages": 5
}
```

* Iterate `page = 1` up to `pagination.total_pages`.
* When `total_records` is `0`, `data` is `[]` and `total_pages` is `0`.
* For incremental syncs in cron jobs, persist the last successful sync timestamp and pass `updated_after=<ISO_TIMESTAMP>` on subsequent runs.

---

## 5. Response Schema & Missing Data Handling

```json
{
  "success": true,
  "message": "Leads fetched successfully",
  "data": [
    {
      "id": "67c1a9f23b4e120012ab3456",
      "user_id": "67b89c112a9e001122334455",
      "name": "John Doe",
      "business_name": "ABC Enterprises",
      "category": "Restaurant",
      "primary_phone": "+919876543210",
      "phone": "+919876543210",
      "all_phones": [
        "+919876543210",
        "+919876543211"
      ],
      "phones": [
        "+919876543210",
        "+919876543211"
      ],
      "email": "contact@example.com",
      "whatsapp_number": "+919876543210",
      "website": "https://example.com",
      "address": "Example Street, Andheri West",
      "area": "Andheri West",
      "city": "Mumbai",
      "state": "Maharashtra",
      "country": "India",
      "latitude": 19.1364,
      "longitude": 72.8296
    }
  ],
  "pagination": {
    "current_page": 1,
    "per_page": 100,
    "total_records": 500,
    "total_pages": 5
  }
}
```

### Handling Missing Information
* **No fabricated data:** Missing scalar fields (`email`, `whatsapp_number`, `website`, `area`, `latitude`, `longitude`, etc.) are returned as `null`.
* **Arrays:** `all_phones` and `phones` are always deduplicated arrays (`[]` when no phone numbers exist).
* **Bulk AI Analysis enrichment:** Any additional email, WhatsApp number, alternative phone numbers, or website discovered by Bulk Website Analysis are automatically merged into the lead response without duplicating numbers.
* Always check for `null` before rendering UI labels, links, or map coordinates in your consumer application.

---

## 6. Error Handling

All error responses return consistent JSON:

```json
{
  "success": false,
  "status": "error",
  "message": "API key has been revoked or disabled.",
  "error": {
    "code": "API_KEY_REVOKED",
    "message": "API key has been revoked or disabled.",
    "details": {}
  },
  "timestamp": "2026-12-21T05:30:00.000000+00:00",
  "request_id": "5b0c7e9a-..."
}
```

| HTTP Status | `error.code` | Cause & Recommended Action |
| :--- | :--- | :--- |
| `401` | `UNAUTHORIZED` | Missing, malformed, or unrecognized `Authorization: Bearer` token. Verify `AI_X_API_KEY`. |
| `403` | `API_KEY_REVOKED` / `FORBIDDEN` | API key was revoked by an admin or user account is suspended. Regenerate a key in Admin → User Management. |
| `404` | `NOT_FOUND` | Endpoint path is incorrect. Verify `/api/v1/ai-x/leads`. |
| `422` | `VALIDATION_ERROR` | Invalid query parameter (e.g., `limit > 500`, `page < 1`, malformed date, or `date_from > date_to`). |
| `429` | `RATE_LIMIT_EXCEEDED` | Rate limit exceeded. Respect the `Retry-After` response header before retrying. |
| `500` | `INTERNAL_ERROR` | Unexpected server error. Retry with exponential backoff. |

---

## 7. Rate Limiting

Default limit: **60 requests per minute** per API key (configurable via `AI_X_API_RATE_LIMIT_PER_MINUTE`).

Every response includes rate-limit headers:

```http
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 59
X-RateLimit-Reset: 1797831060
```

When throttled (`429`), the server also includes `Retry-After: <seconds>`.

---

## 8. cURL Examples

### Fetch ALL Leads for User in One Request
```bash
curl -X GET "https://leadfinder.easymsgsender.com/api/v1/ai-x/leads?all=true" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Accept: application/json"
```

### Fetch First Page (100 leads)
```bash
curl -X GET "https://YOUR-DOMAIN.com/api/v1/ai-x/leads?page=1&limit=100" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Accept: application/json"
```

### Fetch Next Page (Page 2)
```bash
curl -X GET "https://YOUR-DOMAIN.com/api/v1/ai-x/leads?page=2&limit=100" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Accept: application/json"
```

### Filter by City & Category
```bash
curl -G "https://YOUR-DOMAIN.com/api/v1/ai-x/leads" \
  --data-urlencode "page=1" \
  --data-urlencode "limit=100" \
  --data-urlencode "city=Mumbai" \
  --data-urlencode "category=Restaurant" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Accept: application/json"
```

### Incremental Sync (`updated_after` + Date Range)
```bash
curl -G "https://YOUR-DOMAIN.com/api/v1/ai-x/leads" \
  --data-urlencode "updated_after=2026-12-01T00:00:00Z" \
  --data-urlencode "limit=200" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Accept: application/json"
```

---

## 9. Backend Integration Examples

### JavaScript / Node.js

```javascript
// syncLeads.js (Node 18+ built-in fetch)
const AI_X_BASE_URL = process.env.AI_X_BASE_URL || 'https://YOUR-DOMAIN.com';
const AI_X_API_KEY = process.env.AI_X_API_KEY;

async function fetchLeadsPage({ page = 1, limit = 100, city, category, updatedAfter } = {}) {
  const url = new URL('/api/v1/ai-x/leads', AI_X_BASE_URL);
  url.searchParams.set('page', String(page));
  url.searchParams.set('limit', String(limit));
  if (city) url.searchParams.set('city', city);
  if (category) url.searchParams.set('category', category);
  if (updatedAfter) url.searchParams.set('updated_after', updatedAfter);

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${AI_X_API_KEY}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 429) {
    const retryAfter = Number(response.headers.get('Retry-After') || 5);
    await new Promise((r) => setTimeout(r, retryAfter * 1000));
    return fetchLeadsPage({ page, limit, city, category, updatedAfter });
  }

  const payload = await response.json();
  if (!response.ok || !payload.success) {
    throw new Error(`AI_x API error (${response.status}): ${payload.message || 'Request failed'}`);
  }
  return payload;
}

async function fetchAllLeads(filters = {}) {
  const allLeads = [];
  let currentPage = 1;
  let totalPages = 1;

  do {
    const res = await fetchLeadsPage({ ...filters, page: currentPage, limit: 100 });
    allLeads.push(...(res.data || []));
    totalPages = res.pagination?.total_pages || 0;
    currentPage += 1;
  } while (currentPage <= totalPages);

  return allLeads;
}

// Example usage
(async () => {
  const leads = await fetchAllLeads({ city: 'Mumbai', category: 'Restaurant' });
  console.log(`Synced ${leads.length} leads`);
})();
```

---

### PHP / Laravel

```php
<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use RuntimeException;

class AiXLeadSyncService
{
    private string $baseUrl;
    private string $apiKey;

    public function __construct()
    {
        $this->baseUrl = rtrim((string) config('services.ai_x.base_url'), '/');
        $this->apiKey  = (string) config('services.ai_x.api_key');
    }

    public function fetchLeadsPage(int $page = 1, int $limit = 100, array $filters = []): array
    {
        $query = array_filter(array_merge([
            'page'          => $page,
            'limit'         => $limit,
            'search'        => $filters['search'] ?? null,
            'category'      => $filters['category'] ?? null,
            'city'          => $filters['city'] ?? null,
            'state'         => $filters['state'] ?? null,
            'country'       => $filters['country'] ?? null,
            'date_from'     => $filters['date_from'] ?? null,
            'date_to'       => $filters['date_to'] ?? null,
            'updated_after' => $filters['updated_after'] ?? null,
        ], []), fn ($v) => $v !== null && $v !== '');

        $response = Http::withToken($this->apiKey)
            ->acceptJson()
            ->timeout(20)
            ->get("{$this->baseUrl}/api/v1/ai-x/leads", $query);

        if ($response->status() === 429) {
            $retryAfter = max(1, (int) ($response->header('Retry-After') ?? 5));
            sleep($retryAfter);
            return $this->fetchLeadsPage($page, $limit, $filters);
        }

        $body = $response->json() ?? [];
        if ($response->failed() || !($body['success'] ?? false)) {
            $msg = $body['message'] ?? $body['error']['message'] ?? 'Unknown AI_x API error';
            throw new RuntimeException("AI_x API failed ({$response->status()}): {$msg}");
        }

        return $body;
    }

    public function fetchAllLeads(array $filters = []): array
    {
        $all = [];
        $page = 1;

        do {
            $result = $this->fetchLeadsPage($page, 100, $filters);
            $all = array_merge($all, $result['data'] ?? []);
            $totalPages = (int) ($result['pagination']['total_pages'] ?? 0);
            $page++;
        } while ($page <= $totalPages);

        return $all;
    }
}
```

---

### Python

```python
import os
import time
import requests

AI_X_BASE_URL = os.environ.get("AI_X_BASE_URL", "https://YOUR-DOMAIN.com").rstrip("/")
AI_X_API_KEY = os.environ["AI_X_API_KEY"]


def fetch_leads_page(page: int = 1, limit: int = 100, **filters) -> dict:
    params = {"page": page, "limit": limit}
    for key in ("search", "category", "city", "state", "country", "date_from", "date_to", "updated_after"):
        if filters.get(key):
            params[key] = filters[key]

    resp = requests.get(
        f"{AI_X_BASE_URL}/api/v1/ai-x/leads",
        headers={
            "Authorization": f"Bearer {AI_X_API_KEY}",
            "Accept": "application/json",
        },
        params=params,
        timeout=20,
    )

    if resp.status_code == 429:
        retry_after = int(resp.headers.get("Retry-After", "5"))
        time.sleep(retry_after)
        return fetch_leads_page(page=page, limit=limit, **filters)

    payload = resp.json()
    if not resp.ok or not payload.get("success"):
        raise RuntimeError(f"AI_x API error ({resp.status_code}): {payload.get('message')}")
    return payload


def fetch_all_leads(**filters) -> list[dict]:
    leads = []
    page = 1
    while True:
        res = fetch_leads_page(page=page, limit=100, **filters)
        leads.extend(res.get("data", []))
        total_pages = res.get("pagination", {}).get("total_pages", 0)
        if page >= total_pages:
            break
        page += 1
    return leads


if __name__ == "__main__":
    results = fetch_all_leads(city="Mumbai", category="Restaurant")
    print(f"Fetched {len(results)} leads")
```

---

## 10. Map Integration Compatibility

Every lead returned by `/api/v1/ai-x/leads` includes structured location fields designed for map plotting:

* `address`
* `area`
* `city`
* `state`
* `country`
* `latitude` (`number | null`)
* `longitude` (`number | null`)

### Recommended Map Plotting Workflow

1. **Use exact coordinates when present:**
   If `lead.latitude !== null && lead.longitude !== null`, plot the marker directly at `[lead.latitude, lead.longitude]`.
2. **Geocode only when coordinates are missing:**
   When `latitude` or `longitude` is `null`, **do not** treat `address` as coordinates. Build a structured address string from non-null parts and pass it through a geocoding API (e.g., Google Maps Geocoding API, Mapbox Geocoding, or OpenStreetMap Nominatim), then cache the resolved coordinates in your own database so you do not re-geocode the same lead on every page load.

```javascript
// Example: Resolving coordinates safely for Leaflet / Mapbox / Google Maps
function buildGeocodeQuery(lead) {
  return [lead.address, lead.area, lead.city, lead.state, lead.country]
    .filter((part) => typeof part === 'string' && part.trim().length > 0)
    .join(', ');
}

async function resolveCoordinates(lead, geocodeFn) {
  if (typeof lead.latitude === 'number' && typeof lead.longitude === 'number') {
    return { lat: lead.latitude, lng: lead.longitude, source: 'api' };
  }

  const query = buildGeocodeQuery(lead);
  if (!query) {
    return null; // Cannot plot on map without coordinates or address
  }

  const coords = await geocodeFn(query);
  return coords ? { ...coords, source: 'geocoded' } : null;
}

// Rendering popup safely with missing optional fields
function buildMarkerPopupHtml(lead) {
  const title = lead.business_name || lead.name || 'Business Lead';
  const phone = lead.primary_phone || lead.phone || 'N/A';
  const location = [lead.area, lead.city, lead.state, lead.country].filter(Boolean).join(', ');
  return `
    <div>
      <strong>${title}</strong><br/>
      ${lead.category ? `<span>${lead.category}</span><br/>` : ''}
      <span>Phone: ${phone}</span><br/>
      ${lead.email ? `<span>Email: ${lead.email}</span><br/>` : ''}
      ${lead.whatsapp_number ? `<span>WhatsApp: ${lead.whatsapp_number}</span><br/>` : ''}
      ${lead.website ? `<a href="${lead.website}" target="_blank" rel="noopener">Website</a><br/>` : ''}
      ${location ? `<small>${location}</small>` : ''}
    </div>
  `;
}
```
