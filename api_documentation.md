# My Data API Documentation

This document describes the app's backend API surfaces for the Strava analytics dashboard. It is intended for frontend developers, internal tooling, and anyone troubleshooting the data pipeline.

Important: the API is currently a trusted internal API, not a public OAuth-protected API. There is no application-level auth middleware protecting the JSON routes, so they should only be called from trusted frontend code or internal automation.

## Base URL

Production host:
- https://aaronep.pythonanywhere.com

API root:
- /api/v1/

Example:
- GET https://aaronep.pythonanywhere.com/api/v1/activities

## Authentication and authorization status

The backend uses Strava OAuth tokens internally to fetch activity and gear data. The Flask JSON routes themselves do not currently enforce an API key, session auth, or JWT. In practice:

- Strava sync uses stored OAuth credentials in `strava_token.json` and refreshes them as needed.
- Webhook events are accepted from Strava at `/webhook` using the configured `verify_token`.
- Frontend/API consumers should treat the `/api/*` routes as internal/trusted endpoints.

## Data freshness and sync behavior

The application uses a just-in-time sync pattern. Most read endpoints may trigger or depend on queue processing before returning fresh data. This means a frontend request can behave like:

1. Validate or process queued Strava webhook events.
2. Fetch missing activity details.
3. Return data from Supabase.

This is designed to reduce stale data and keep the UI current without waiting for a long-running background worker.

## Response conventions

- Success responses generally return JSON objects.
- Error responses typically use `{"error": "..."}` and an HTTP status code such as 400, 403, 404, 429, or 500.
- Some endpoints return arrays or nested dictionaries directly.
- Dates are generally ISO-8601 strings, often in `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SSZ` format.
- Pagination is currently supported for activities with `page` and `per_page` query parameters.

## Endpoint inventory

| Method | Path | Purpose | Notes |
| --- | --- | --- | --- |
| GET | /webhook | Strava subscription handshake and webhook receiver | Internal integration endpoint |
| POST | /api/process-queue | Process queued webhook events | Accepts optional `key` param for cron auth |
| POST | /api/v1/sync-strava | Trigger a Strava sync | Optional JSON body with `after_date` and `is_webhook` |
| GET | /api/v1/segment-report | Segment performance report | Bucketed by distance and grade |
| GET | /api/v1/speed-trends | Speed trend analytics | Gear + segment bucketed analysis |
| GET | /api/v1/power-trends | Power trend analytics (monthly summary) | Time-bucketed monthly top-3 power comparisons (preserved for backwards compatibility) |
| GET | /api/v1/power-trends-by-gear | Power trend analytics by gear | Bucketed efforts per gear with trendlines, 3-month prediction, and all-time/12m summaries |
| GET | /api/v1/actual-power-trends | Actual device power meter trends | Per-segment efforts where `device_watts = 1` |
| GET | /api/v1/power-profile | Peak power profile & MMP curves | Best 5s/30s/5min/20min/1h history and MMP curve data |
| GET | /api/v1/chain-usage | Chain and maintenance tracking | Includes target mapping and maintenance state |
| POST | /api/v1/gear/update-chain-wax | Mark chain wax as done today | JSON body with `gear_id`; no authentication |
| POST | /api/v1/gear/update-sealant-replacement | Mark sealant replacement as done today | JSON body with `gear_id`; no authentication |
| GET | /api/v1/bicycle-usage | Usage by bike and month | Year/month totals and historical distance |
| GET | /api/v1/activities | Paginated activity records | Main list endpoint for UI dashboard |
| GET | /api/v1/activity/<activity_id> | Detailed activity + effort metrics | Includes rankings and peak-power stats |
| GET | /api/detect-gear-for-activity/<activity_id> | Single-activity gear detection | Runs Dropbox FIT matching |
| GET | /api/v1/process-all-dropbox-fit | Batch Dropbox FIT processor | Streams NDJSON progress events |
| GET | /api/v1/bike-comparison | Bike comparison overview | Intended for comparison views |

## 1. Sync Strava

### POST /api/v1/sync-strava

Trigger a sync from the frontend or automation script.

Request body (JSON, optional):

```json
{
  "after_date": "2024-01-01",
  "is_webhook": false
}
```

Fields:
- `after_date` (string, optional): Limit fetches to activities after this date in `YYYY-MM-DD` format.
- `is_webhook` (boolean, optional): Run a lighter sync path for webhook-driven updates.

Success response:

```json
{
  "success": true,
  "summary": "Last Sync: 2026-04-14 12:34:56 | Activities: +3 | Gear: +1 | Segments: +2, -0"
}
```

Error response:

```json
{
  "success": false,
  "error": "An unexpected error occurred: ..."
}
```

Notes:
- This route wraps `sync_strava_data(...)`.
- In webhook mode, it skips heavier backfills and returns faster.
- The sync may take several seconds depending on the number of fetched activities.

## 2. Process queued webhook events

### POST /api/process-queue

Processes pending events in the queue, including Strava event reconciliation and activity detail refreshes.

Optional auth:
- `?key=<QUEUE_SECRET>` or JSON body with `{"key": "..."}` when `QUEUE_SECRET` is configured.

Success response:

```json
{
  "success": true,
  "processed": 3,
  "new_activities": 2,
  "message": "Queue processed successfully"
}
```

If already processing:

```json
{
  "success": true,
  "message": "Processing already in progress — please wait",
  "processed": 0,
  "new_activities": 0
}
```

## 3. Segment report

### GET /api/v1/segment-report

Returns segment performance data bucketed by distance and grade.

Example response:

```json
{
  "Short (0-3km) / Steep (8%+)": {
    "Segment Name": [
      {
        "average_cadence": 85.0,
        "average_hr": 160.0,
        "average_watts": 250.5,
        "date": "10/24/2023",
        "elapsed_time": 120,
        "gear": "Cannondale FS",
        "is_estimated": false,
        "rank": 1
      }
    ]
  }
}
```

## 4. Speed trends

### GET /api/v1/speed-trends

Returns per-gear, per-segment speed trend data, including:
- bucketed segment groups
- trendline values
- summary performance ranking
- predicted 3-month speed

Example response:

```json
{
  "Short (0-3km) / Low (1-4%)": {
    "segments": ["Segment 1", "Segment 2"],
    "gears": {
      "Road Bike": {
        "description": "Increasing (+0.24 mph/month)",
        "prediction": "Predicted speed in 3 months: 18.50 mph.",
        "efforts": [
          {
            "date": "2023-10-24",
            "elapsed_time": 450,
            "segment_name": "Segment 1",
            "speed": 17.5,
            "timestamp": 1698105600.0
          }
        ],
        "trendline": [17.0, 17.2, 17.5]
      }
    },
    "summary_all": {
      "fastest_gear": "Road Bike",
      "performance": [
        {
          "average_speed": 17.4,
          "gear": "Road Bike"
        }
      ]
    }
  }
}
```

## 5. Power trends

### GET /api/v1/power-trends

Returns monthly power trends for effort buckets by distance and grade. This endpoint is useful for comparing performance changes over time.

Example response:

```json
{
  "Medium (3-8km) / Medium (4-8%)": {
    "segments": ["Another Segment"],
    "data": [
      {
        "avg_power": 245.5,
        "month": "2023-10",
        "num_efforts": 5
      }
    ]
  }
}
```

### GET /api/v1/power-trends-by-gear

Returns per-gear, per-bucket power trend analytics matching the `/power-trends` UI view, including:
- bucketed segment groups (`Short (0-3km)`, `Medium (3-8km)`, `Long (8km+)` × `Flat (<1%)`, `Low (1-4%)`, `Medium (4-8%)`, `Steep (8%+)`)
- per-gear efforts, linear regression trendline, trend description, and 3-month prediction
- `summary_all` and `summary_12m` gear rankings

Example response:

```json
{
  "Short (0-3km) / Low (1-4%)": {
    "segments": ["Segment 1", "Segment 2"],
    "gears": {
      "Road Bike": {
        "description": "Increasing (+2.4 W/month)",
        "prediction": "Predicted power in 3 months: 265 W.",
        "efforts": [
          {
            "date": "2023-10-24",
            "power": 250.5,
            "segment_name": "Segment 1",
            "timestamp": 1698105600.0
          }
        ],
        "trendline": [245.0, 248.2, 250.5]
      }
    },
    "summary_all": {
      "strongest_gear": "Road Bike",
      "performance": [
        { "gear": "Road Bike", "average_power": 255.0 }
      ]
    },
    "summary_12m": {
      "strongest_gear": "Road Bike",
      "performance": [
        { "gear": "Road Bike", "average_power": 260.0 }
      ]
    }
  }
}
```

### GET /api/v1/actual-power-trends

Returns segment effort power data using **only** real power meter readings (`device_watts = 1`), grouped by segment name and sorted chronologically. Useful for month-over-month and year-over-year comparisons in 3rd party UIs.

Example response:

```json
{
  "all_segments": ["Park Sprint", "Hill Climb"],
  "data": {
    "Park Sprint": [
      {
        "date": "2026-06-15",
        "year": "2026",
        "month_num": 6,
        "value": 312.5,
        "avg_watts": 312.5,
        "best_watts": 312.5
      }
    ]
  }
}
```

### GET /api/v1/power-profile

Returns peak power history across standard durations (`5s`, `30s`, `5min`, `20min`, `1h`) and per-activity mean maximal power (`mmp_curve`) data derived from FIT/stream power data.

Example response:

```json
{
  "has_profile_data": true,
  "rider_weight_kg": 75.0,
  "data": {
    "5s": [
      {
        "date": "2026-06-15",
        "year": "2026",
        "month_num": 6,
        "value": 920.5,
        "activity_id": 1234567890,
        "activity_name": "Afternoon Ride",
        "bike_id": "b123456",
        "bike_name": "Road Bike",
        "bike_source": "Detected"
      }
    ],
    "30s": [],
    "5min": [],
    "20min": [],
    "1h": []
  },
  "mmp_curve_data": [
    {
      "date": "2026-06-15",
      "activity_id": 1234567890,
      "activity_name": "Afternoon Ride",
      "bike_id": "b123456",
      "bike_name": "Road Bike",
      "source": "fit",
      "values": {
        "5": 920.5,
        "30": 580.0,
        "300": 320.4,
        "1200": 265.2,
        "3600": 230.1
      }
    }
  ]
}
```

## 6. Chain usage

### GET /api/v1/chain-usage

Returns wear and maintenance information for configured bikes, including:
- miles since last chain replacement
- miles since last wax
- wheel/bike maintenance mapping
- trainer target mapping

Example response:

```json
{
  "all_bikes": [
    {
      "id": "b123456",
      "name": "Road Bike",
      "chain_target_id": null,
      "last_chain_replacement": "2026-02-01",
      "last_chain_wax": "2026-02-01",
      "last_sealant_replacement": "2026-07-01",
      "days_since_sealant": 20,
      "days_until_sealant_due": 100,
      "miles_last_year": 1250.5,
      "miles_since_replacement": 250.0,
      "miles_since_wax": 100.5
    }
  ],
  "main_bikes": [],
  "trainer_bikes": []
}
```

## 7. Gear maintenance updates

These endpoints mark the selected maintenance action as completed on the server's current local date. The date is not supplied by the caller. Each endpoint updates only its corresponding gear field, so the two actions are independent. Repeating a request on the same day is safe; a later request sets the date to that later day.

Both endpoints currently have no application-level authentication, consistent with the rest of the JSON API. They modify persistent gear data, so only trusted callers should use them. CORS restrictions do not authenticate non-browser callers.

### POST /api/v1/gear/update-chain-wax

Mark chain wax as completed today.

Request body:

```json
{
  "gear_id": "b123456"
}
```

### POST /api/v1/gear/update-sealant-replacement

Mark sealant replacement as completed today when it is due.

Request body:

```json
{
  "gear_id": "b123456"
}
```

The third-party app should call this endpoint only when it determines sealant replacement is needed. It updates `last_sealant_replacement` to the server's current local date.

Success response (both endpoints):

```json
{
  "success": true,
  "gear": {
    "id": "b123456",
    "name": "Road Bike",
    "last_chain_wax": "2026-12-16"
  }
}
```

For the sealant endpoint, the returned gear object contains `last_sealant_replacement` instead of `last_chain_wax`.

Errors:

| Status | Response | Meaning |
| --- | --- | --- |
| 400 | `{"error": "gear_id is required"}` | Missing or invalid JSON `gear_id` |
| 404 | `{"error": "Gear not found"}` | No gear row matches the supplied ID |
| 500 | `{"error": "..."}` | The database update failed |

## 8. Bicycle usage

### GET /api/v1/bicycle-usage

Returns mileage totals by bike, split by year and month.

Example response:

```json
{
  "Road Bike": {
    "all_time_total_activities": 120,
    "all_time_total_distance": 3400.5,
    "years": {
      "2023": {
        "months": {
          "2023-10": {
            "activities": 10,
            "distance": 250.0
          }
        },
        "total_activities": 45,
        "total_distance": 1200.0
      }
    }
  }
}
```

## 9. Activities list

### GET /api/v1/activities

Returns a paginated list of activities from the synced Strava data.

Query params:
- `page` (integer, optional, default `1`)
- `per_page` (integer, optional, default `25`)

Example response:

```json
{
  "page": 1,
  "per_page": 25,
  "total_activities": 250,
  "total_pages": 10,
  "activities": [
    {
      "average_heartrate": 145.0,
      "average_watts": 185.2,
      "average_speed_mph": 17.5,
      "date_iso": "2023-10-24",
      "detected_gear_name": "Cannondale F29",
      "distance": 45000.0,
      "distance_miles": 27.96,
      "formatted_date": "2023-10-24 15:30",
      "gear_name": "Road Bike",
      "id": 1234567890,
      "moving_time": 5400,
      "moving_time_str": "1:30:00",
      "name": "Afternoon Ride",
      "start_date_local": "2023-10-24T15:30:00Z"
    }
  ]
}
```

Notes:
- `gear_name` is the bike assigned in Strava.
- `detected_gear_name` is a bike inferred from FIT-file mapping if available.

## 10. Activity details

### GET /api/v1/activity/<activity_id>

Returns detailed information for one activity, including:
- core activity metadata
- peak power metrics (`best_5s`, `best_30s`, `best_5min`, `best_20min`, `best_1h`, `norm_power`)
- effort records
- per-segment rankings (`all_time`, `this_year`, `same_gear`, `same_gear_this_year`)

Example response:

```json
{
  "activity": {
    "average_cadence": 85.0,
    "average_heartrate": 145.0,
    "average_speed_mph": 17.5,
    "average_watts": 185.2,
    "best_1h": 220.5,
    "best_20min": 265.2,
    "best_30s": 650.0,
    "best_5min": 324.5,
    "best_5s": 850.2,
    "distance": 45000.0,
    "distance_miles": 27.96,
    "formatted_date": "2023-10-24 15:30",
    "gear_id": "b123456",
    "gear_name": "Road Bike",
    "id": 1234567890,
    "moving_time": 5400,
    "moving_time_str": "1:30:00",
    "name": "Afternoon Ride",
    "norm_power": 250.8,
    "start_date_local": "2023-10-24T15:30:00Z"
  },
  "efforts": [
    {
      "average_cadence": 85.0,
      "average_heartrate": 160.0,
      "average_speed": 18.5,
      "average_watts": 250.5,
      "distance": 1200.0,
      "distance_miles": 0.75,
      "elapsed_time": 240,
      "id": 987654321,
      "rankings": {
        "all_time": { "rank": 5, "total": 120 },
        "same_gear": { "rank": 2, "total": 45 },
        "same_gear_this_year": { "rank": 1, "total": 10 },
        "this_year": { "rank": 3, "total": 30 }
      },
      "segment_id": 12345,
      "segment_name": "Park Sprint",
      "start_date_local": "2023-10-24T15:45:00Z",
      "time_str": "4:00"
    }
  ]
}
```

## 11. Detect gear for an activity

### GET /api/detect-gear-for-activity/<activity_id>

Manually triggers Dropbox FIT-file analysis for a single activity. The backend will search Dropbox for a matching FIT file, extract sensor identifiers, and update `detected_gear_id` when a mapping matches.

Success response:

```json
{
  "success": true
}
```

Error response:

```json
{
  "success": false,
  "error": "Error message details"
}
```

Notes:
- This is synchronous and may take several seconds.
- It is intended for manual fixes or admin actions rather than routine reads.

## 12. Batch Dropbox processing

### GET /api/v1/process-all-dropbox-fit

Streams batch processing updates as NDJSON (`application/x-ndjson`). This route scans Dropbox for `.fit` files, matches them to recent Strava activities, and upgrades associated performance metrics when a match is found.

Example stream:

```json
{"status":"starting","message":"Starting batch processing..."}
{"status":"info","message":"Found 12 files to process."}
{"status":"processing","file":"ride.fit"}
{"status":"success","file":"ride.fit","message":"Matched and updated activity: Afternoon Ride"}
{"status":"done","message":"Batch processing complete."}
```

## 13. Bike comparison

### GET /api/v1/bike-comparison

Returns the full bike comparison dataset produced by `generate_bike_comparison_data(...)`, including pairwise segment comparisons, rankings, and speed/power metrics across configured bikes.

Query params:
- `refresh` (string, optional): Set to `1` to bypass the cache and recompute fresh comparison data (`?refresh=1`).

Error response:

```json
{
  "error": "Error message details"
}
```

## 14. Strava webhook integration

### GET /webhook

Used by Strava during subscription setup and verification.

Expected behavior:
- Strava sends `hub.mode=subscribe`, `hub.challenge`, and `hub.verify_token`.
- If the token matches the configured app token, the app responds with:

```json
{
  "hub.challenge": "<challenge>"
}
```

### POST /webhook

Receives Strava activity-create/update/delete events. The data is queued and later processed by `/api/process-queue`.

Response:

```text
EVENT_RECEIVED
```

## Common development notes

- The backend stores its primary truth in Supabase.
- The app partially uses a queue-based JIT refresh pattern to avoid stale UI data.
- Not all endpoints are equally cheap: `detect-gear-for-activity` and the Dropbox batch job are more expensive than basic reads.
- `api_documentation.md` should be treated as the live contract for the frontend team; if a route behavior changes, update this file at the same time.

## Security and operations notes

This app contains some operational risks that are worth addressing before it is treated as a production API:

- Hard-coded credentials and secrets are present in the codebase (`DROPBOX_*`, Strava client secret, and likely other config values).
- The JSON API currently has no application-level auth layer.
- CORS is restricted but still server-trust based rather than user-scoped.
- The app should move sensitive config to environment variables and exercise least-privilege access.

These are not necessarily blockers for a private dashboard, but they are important if this API will ever be consumed outside your trusted internal environment.