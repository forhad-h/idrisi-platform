/**
 * The aircraft icon for deck.gl's IconLayer: an SVG pointing north, used as a
 * mask so the layer colours it by altitude and rotates it by heading.
 */
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">' +
  '<path fill="#000" d="M32 2c2.6 0 4 2.6 4 6v14l22 13v6l-22-6v13l7 5v5l-11-3-11 3v-5l7-5V35l-22 6v-6l22-13V8c0-3.4 1.4-6 4-6z"/>' +
  "</svg>";

export const AIRCRAFT_ICON = {
  id: "aircraft",
  url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`,
  width: 64,
  height: 64,
  anchorY: 32,
  mask: true,
} as const;
