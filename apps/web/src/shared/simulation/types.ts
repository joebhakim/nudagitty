import type { SimulationResult } from "@nudagitty/core";
import type { ScatterPoint } from "../charts/CategoryOutcomePlot";

export type BinaryCell = { x: 0 | 1; y: 0 | 1; weight: number; count: number; percent: number; columnPercent: number };

export type BinaryContinuousGroup = { value: 0 | 1; count: number; weight: number; mean: number | null; share: number };

export type WeightedScatterSummary = {
  meanX: number;
  meanY: number;
  correlation: number | null;
  slope: number;
  intercept: number;
};

export type BinaryOutcomeContrastSummary = { yAtX0: number | null; yAtX1: number | null; diff: number | null };

export type NodeDistributionSummary = {
  domain: [number, number] | null;
  finiteSamples: number[];
  histogram18: number[];
  histogram20: number[];
};

export type PairDerivedSummary = {
  points: ScatterPoint[];
  stats: WeightedScatterSummary | null;
  binaryCells: BinaryCell[];
  binaryContrast: BinaryOutcomeContrastSummary;
  binaryContinuousGroups: BinaryContinuousGroup[];
  xDomain: [number, number];
  yDomain: [number, number];
  ySampleDomain: [number, number];
};

export type SimulationDerivedCache = {
  simulation: SimulationResult;
  nodes: Map<string, NodeDistributionSummary>;
  pairs: Map<string, PairDerivedSummary>;
};
