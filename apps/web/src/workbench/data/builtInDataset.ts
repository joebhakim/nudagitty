import { builtInDatasets, csvFromDataset, documentFromDataFrameV3, parseCsvToDataFrame } from "@nudagitty/core";

/** Both entry points use the CSV import path and keep the canonical registry asset intact. */
export function builtInDatasetDocument(id: string) {
  const dataset = builtInDatasets().find((candidate) => candidate.id === id);
  const csv = csvFromDataset(id);
  if (!dataset || !csv) throw new Error(`Couldn't load the built-in dataset "${id}".`);
  return documentFromDataFrameV3(parseCsvToDataFrame(csv), {
    title: dataset.label,
    datasetName: `${id}-imported`
  });
}
