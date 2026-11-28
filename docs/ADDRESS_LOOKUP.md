# Address lookup and member marker expiry

## Address provider

New lead address suggestions use [Photon](https://github.com/komoot/photon), an OpenStreetMap geocoder with search-as-you-type and coordinates in the same GeoJSON response. The existing Leaflet map, map tile settings, lead save path, territory computation and ownership rules are unchanged.

- Searches start after three characters, are debounced by 400 ms, return at most five results, cancel outdated requests and cache up to 30 queries within the mounted form.
- Search text goes directly from the browser to `https://photon.komoot.io/api/`; app authentication tokens, member data and Supabase credentials are not sent.
- Search bias uses the chosen map point or the organization's configured map center; it does not restrict global results.
- Selecting a suggestion fills the address, latitude and longitude. Creating the lead stores these values in the existing `leads` row. Existing map-query invalidation then displays the pin, subject to current filters, permissions and layer visibility.
- Manual address and coordinate entry, GPS location and click-to-add remain available. There are no Google address requests or Google retention restrictions.

### License and public service limitations

Photon's software is Apache 2.0 licensed. Its OSM data is governed by the [Open Database License](https://www.openstreetmap.org/copyright), which permits storage and use with Leaflet and point-in-polygon calculations, subject to attribution and applicable share-alike obligations if derived databases are publicly distributed. Address suggestions include OSM attribution; map attribution is preserved. Coordinates are stored as normal CRM lead fields without a provider-specific expiration period.

The public Photon service explicitly permits project use at reasonable request volumes, but excessive usage can be throttled or banned; availability is not guaranteed and policies may change. For sustained heavy use, operate a private Photon instance instead of relying on this public demonstration service. Empty results and service failures leave manual entry available. No API key or paid plan is required.

## Member markers

The map hides member positions at an age of 12 hours (43,200,000 milliseconds), including the signed-in member's old shared location marker. The shorter organization-configured stale styling still applies before expiry. A live clock schedules expiry independently of location polling and rechecks when the tab is focused or becomes visible.

This is display-only filtering: it does not delete members, change location-sharing permissions, remove historical locations or affect the separate current-device GPS indicator. Employee detail history remains available under existing permissions.