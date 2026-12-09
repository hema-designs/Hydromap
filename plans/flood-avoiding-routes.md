# Flood-Avoiding Route Planning

## Goal

Change Hydromap from merely scoring ordinary Mapbox alternatives to actively searching for a route with zero overlap against the app's current simulated **High** and **Very high** flood-risk zones.

The product must remain honest:

- “Flood-avoiding” means no high-risk overlap was detected by Hydromap's current simulation.
- It is not a guarantee that roads are physically dry.
- If no zero-exposure candidate can be found, Hydromap must show the least-exposed route with a prominent warning and must not call it safe or recommended.

## Current Behavior to Replace

- `src/App.tsx` requests Mapbox driving alternatives between the selected origin and destination.
- `enrichRoute` checks returned route coordinates against simulated hex polygons and calculates an exposure percentage.
- The UI recommends whichever ordinary alternative has the lowest exposure.
- Red line segments are drawn over portions intersecting High or Very-high zones.
- The route geometry is not changed to avoid those zones.
- Rainfall changes recalculate exposure but do not generate a new detour route.

## Product Behavior

### Successful flood-avoiding search

- Prefer candidates with `0%` High/Very-high exposure.
- Among zero-exposure candidates, select the shortest travel duration.
- Label the selected route **Flood-avoiding route**.
- Use the shield treatment and show **No high-risk exposure detected**.
- The route line should be entirely teal because there are no red hazard segments.
- Keep the disclosure: **Live road route · Flood avoidance uses simulated risk zones**.

### No zero-exposure route found

- Select the candidate with the lowest exposure percentage.
- Break ties by flooded distance, then duration.
- Show a visible warning above the route options:
  - **No flood-avoiding route found**
  - **Showing the lowest-exposure route. Red sections cross simulated high-risk zones.**
- Label its badge **Lowest exposure**, not “Recommended” or “Safe.”
- Change the action label to **Start lowest-exposure route**.
- Starting remains available because the user may still need a route, but the warning remains visible before navigation begins.
- The turn-by-turn panel should retain a compact warning whenever the active route has nonzero exposure.

### Rainfall changes

- Recalculate displayed exposure immediately from the new simulated zones.
- Debounce a fresh avoidance search after the slider settles so the app does not call Mapbox on every slider movement.
- Show **Rechecking flood-safe alternatives…** while rerouting.
- Abort stale searches when rainfall, origin, or destination changes again.
- If an active navigation route becomes exposed after rainfall changes, end navigation and return to route selection with the updated warning rather than silently continuing on a newly risky route.

## Routing Algorithm

Mapbox Directions does not accept arbitrary polygon avoidance areas in the current frontend integration. Implement a bounded, best-effort detour search with intermediate waypoints.

### 1. Fetch ordinary alternatives

- Keep the existing Directions request with:
  - `alternatives=true`
  - `geometries=geojson`
  - `overview=full`
  - `steps=true`
- Normalize geometry, distance, duration, and maneuver steps exactly once.
- Score all returned alternatives with `enrichRoute`.
- If any candidate has zero exposure, stop and rank the candidates.

### 2. Identify contiguous hazard runs

Extend route enrichment to return enough information for avoidance:

- Keep `hazardSegments` for red map rendering.
- Group adjacent hazardous coordinate pairs into contiguous hazard runs.
- For each run, retain:
  - entry coordinate
  - midpoint
  - exit coordinate
  - intersected zone IDs
  - approximate route bearing through the run
- Deduplicate repeated zone IDs so dense route geometry does not produce redundant detours.

### 3. Generate detour waypoint candidates

Use the least-exposed ordinary route as the baseline.

- Process at most the first two distinct hazard runs, ordered from origin to destination.
- For each run, calculate points on both perpendicular sides of the route.
- Start the offset beyond the intersected hex footprint and increase it through a small fixed set of distances until the point is outside every High/Very-high polygon.
- Reject waypoint candidates that:
  - remain inside a High/Very-high polygon
  - fall outside the Bengaluru map/search operating bounds
  - are nearly identical to another candidate
- Generate:
  - left-side single-waypoint route
  - right-side single-waypoint route
  - when two separate hazard runs exist, bounded two-waypoint left/right combinations
- Preserve waypoint order from origin to destination.

### 4. Fetch and score detours

- Request Mapbox Directions routes through each waypoint candidate.
- Limit the search to a small fixed request budget, targeted at no more than six detour requests per search.
- Run a small number concurrently rather than firing all requests without a cap.
- Use the same `AbortController` for the complete search.
- Flatten and normalize all returned alternatives.
- Deduplicate routes using rounded geometry coordinates or an equivalent stable geometry signature.
- Score every route against the same current zone snapshot used to generate detours.
- Stop scheduling additional candidates once a zero-exposure route is found, while allowing already-started requests to settle safely.

### 5. Rank results

Rank using this order:

1. zero exposure before nonzero exposure
2. lower exposure percentage
3. lower flooded distance
4. shorter duration

Keep a small set of meaningfully distinct results for the UI:

- Maximum three displayed routes.
- Always include the best-ranked candidate.
- Avoid showing duplicate geometries or options with effectively identical exposure and duration.

### 6. Failure handling

- If detour requests fail but the initial Mapbox alternatives succeeded, continue with the best initial route and show the no-flood-avoiding-route warning.
- Only show the existing **Route unavailable** error when no usable route geometry was returned at all.
- A malformed route without maneuver steps should retain the existing fallback navigation step.
- Do not retry indefinitely.

## Data and State Changes

Implement in `src/App.tsx` without new dependencies.

### Route model

Extend `RouteOption` with:

- `hazardRuns`
- `intersectedZoneIds`
- optional candidate provenance such as `direct` or `detour`

Add focused local types for:

- hazard run
- route search result/status
- waypoint candidate

### Pure helpers

Extract local pure functions for:

- grouping contiguous hazardous segments
- checking whether a point is in any high-risk zone
- calculating route bearing and perpendicular offsets
- generating bounded detour waypoint candidates
- normalizing Mapbox routes
- generating a geometry signature
- ranking and selecting display candidates

Keep these helpers near the existing route geometry utilities unless the file becomes materially harder to navigate; no new abstraction or dependency is required solely for this change.

### Search state

Replace the direct one-request route effect with a single orchestrated async search:

- direct alternatives
- optional detour expansion
- scoring
- ranking
- final state update

Track whether the app is:

- finding routes
- searching flood-avoiding detours
- ready with a zero-exposure route
- ready with fallback only
- unavailable

Continue using request cancellation to prevent stale responses from overwriting newer origin, destination, or rainfall choices.

## Interface Changes

Update `src/App.tsx` and `src/index.css`.

### Route options

- Replace the current lowest-exposure recommendation logic with ranking metadata produced by the route search.
- Zero-exposure route:
  - shield icon
  - **Flood-avoiding route**
  - green success badge
  - `0% high-risk exposure`
- Nonzero fallback:
  - warning icon
  - **Lowest-exposure route**
  - amber warning badge
  - retain exact exposure percentage and distance/time
- Other exposed alternatives should use neutral styling plus their exposure percentage.

### Warning and loading states

- Add a detour-search loading message distinct from the initial Mapbox route loading message.
- Add the fallback warning panel described above.
- Keep all simulation disclosures visible and concise.

### Map treatment

- Continue drawing the selected route as the primary teal line.
- Continue drawing High/Very-high overlap as coral/red segments only.
- A successful zero-exposure route naturally has no red overlay.
- Keep alternative routes visually subordinate.
- Do not introduce green/red traffic semantics; labels must explicitly say the red overlay represents simulated flood exposure.
- Maintain route-line hierarchy over map detail and preserve road labels for navigation context.

### Turn-by-turn mode

- Use the selected ranked route's existing Mapbox steps.
- For zero exposure, show **Flood-avoiding preview**.
- For fallback routes, keep a compact coral warning: **Route includes simulated high-risk sections**.
- Do not describe navigation as live GPS guidance; retain the step-advance simulation disclosure.

## Accessibility and Responsive Behavior

- Warning and success states must include text and icons, not color alone.
- Add `aria-live="polite"` to route-search status and fallback messaging.
- Keep controls keyboard operable.
- Preserve reduced-motion behavior for camera transitions and indicators.
- On narrow screens, keep the warning above the Start action and allow it to wrap without covering route options.

## Verification

### Automated checks

Run the repository-prescribed commands:

- `pnpm format`
- `pnpm exec tsc --noEmit`
- `pnpm build`

### Functional scenarios

Verify in the existing Figma Make preview:

1. A route with an ordinary zero-exposure alternative selects it and shows no red segments.
2. A route whose direct alternatives are exposed triggers detour searching.
3. A generated zero-exposure detour becomes selected even when it is slower than an exposed direct route.
4. When every candidate remains exposed, the least-exposed route is selected with the explicit warning and no safe/recommended wording.
5. Changing rainfall updates exposure and triggers one debounced reroute rather than repeated requests.
6. Changing origin or destination aborts the old search and displays only results for the latest pair.
7. Detour-request failure still leaves usable initial alternatives.
8. Start route uses maneuver steps for both direct and waypoint-generated routes.
9. A fallback route keeps its exposure warning in navigation mode.
10. Reduced-motion mode avoids animated camera transitions.
11. Desktop and mobile layouts keep warnings and actions readable without obscuring the route.

## Scope Boundaries

- Do not claim real-time road flooding or guaranteed physical safety.
- Do not add a backend, database, new routing provider, or new package.
- Do not change the simulated hex-risk model in this task.
- Do not implement continuous GPS navigation; this remains a turn-by-turn preview.
- Do not interpret the red route overlay as traffic congestion.
