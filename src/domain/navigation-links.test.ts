import { describe, expect, it } from "vitest";

import {
  appleMapsDestinationUrl,
  googleMapsDestinationUrl,
  openStreetMapDirectionsUrl,
  wazeDestinationUrl,
} from "./navigation-links";

const station = { latitude: 42.0406391, longitude: -1.5900283 };
const me = { latitude: 41.65, longitude: -0.88 };

describe("enlaces de navegación", () => {
  it("Google Maps: destino en coche y salida solo si se comparte", () => {
    expect(googleMapsDestinationUrl(station)).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=42.04064%2C-1.59003&travelmode=driving",
    );
    expect(googleMapsDestinationUrl(station, me)).toContain(
      "origin=41.65000%2C-0.88000",
    );
  });

  it("Waze y Apple Maps solo reciben el destino", () => {
    expect(wazeDestinationUrl(station)).toBe(
      "https://waze.com/ul?ll=42.04064%2C-1.59003&navigate=yes",
    );
    expect(appleMapsDestinationUrl(station)).toBe(
      "https://maps.apple.com/?daddr=42.04064%2C-1.59003&dirflg=d",
    );
  });

  it("OpenStreetMap conserva el formato salida;destino", () => {
    expect(openStreetMapDirectionsUrl(station)).toBe(
      "https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=%3B42.04064%2C-1.59003",
    );
    expect(openStreetMapDirectionsUrl(station, me)).toContain(
      "route=41.65000%2C-0.88000%3B42.04064%2C-1.59003",
    );
  });
});
