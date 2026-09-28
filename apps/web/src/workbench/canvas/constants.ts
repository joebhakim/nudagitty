import type { CanvasViewport } from "./types";

export const BASE_VIEWBOX = { width: 1000, height: 700 };

export const DEFAULT_VIEWPORT: CanvasViewport = { cx: 0, cy: 0, zoom: 1 };

export const NODE_VIEW_MARGIN = { x: 100, top: 110, bottom: 130 };

export const BASIC_NODE_VIEW_MARGIN = { x: 66, top: 86, bottom: 118 };

export const BASIC_VIEWPORT_ZOOM_BONUS = 1.12;

export const EDGE_SOURCE_CLEARANCE = 1.5;

export const EDGE_ARROW_TIP_EXTENSION_FACTOR = 1.88;

export const EDGE_ARROW_NODE_OVERLAP = 1.2;

export const EDGE_CROWDED_FAN_THRESHOLD = 2;

export const EDGE_CROWDED_FAN_SPACING = 44;

export const EDGE_CROWDED_FAN_MAX_OFFSET = 68;

export const EDGE_OUTGOING_FAN_THRESHOLD = 2;

export const EDGE_OUTGOING_FAN_SPACING = 24;

export const EDGE_OUTGOING_FAN_MAX_OFFSET = 36;

export const EDGE_ENDPOINT_PORT_SPACING = 18;

export const EDGE_ENDPOINT_PORT_MAX_OFFSET = 26;

export const EDGE_ENDPOINT_PORT_DISTANCE = 64;

export const FLOW_NODE_WIDTH = 142;

export const FLOW_NODE_HEIGHT = 150;

export const FLOW_NODE_CENTER_X = 71;

export const FLOW_NODE_CENTER_Y = (42 / 152) * FLOW_NODE_HEIGHT;

export const PENTAGON_POINTS = "0,-25 23.8,-7.7 14.7,20.2 -14.7,20.2 -23.8,-7.7";

export const NODE_DISTRIBUTION_PLOT_X = -48;

export const NODE_DISTRIBUTION_PLOT_Y = 40;

export const NODE_DISTRIBUTION_PLOT_WIDTH = 96;

export const NODE_DISTRIBUTION_PLOT_HEIGHT = 32;

export const NODE_DISTRIBUTION_ANNOTATION_Y = 86;

export const NODE_DISTRIBUTION_BOUNDS = {
  left: NODE_DISTRIBUTION_PLOT_X - 5,
  right: NODE_DISTRIBUTION_PLOT_X + NODE_DISTRIBUTION_PLOT_WIDTH + 5,
  top: NODE_DISTRIBUTION_PLOT_Y - 5,
  bottom: NODE_DISTRIBUTION_ANNOTATION_Y + 16
};
