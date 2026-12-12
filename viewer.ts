import { initDevice } from "../device.ts";
import { mountLiveViews } from "../moduleserver/live-views.ts";
import { fourUpCells } from "./app-shell.ts";
import { LocalBlobStore, loadVolumeIntoScene, percentileWindowLevel, volumeToZarr } from "../../logic/ingest.ts";
import { readVolume } from "../../logic/readers/registry.ts";
import { applyRowMajor } from "../mat4.ts";

type FileLocation = { name: string; url: string };
type Mask = FileLocation & { label: string; color: [number, number, number] };
type Study = {
  studyId: string; participantId: string; dataset: string; doi: string;
  license: string; downloadId: number; image: FileLocation; masks: Mask[];
};

const DEFAULT_STUDY = "BCBM-RadioGenomics-0-0";
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (message: string) => { el("status").textContent = message; };

async function getStudy(): Promise<Study> {
  const id = new URLSearchParams(location.search).get("study") ?? DEFAULT_STUDY;
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error("Invalid study ID.");
  const response = await fetch(new URL("studies/" + id + ".json", location.href));
  if (!response.ok) throw new Error("Study unavailable: " + id);
  const study = await response.json() as Study;
  if (study.studyId !== id || study.downloadId !== 50097 || !study.masks.length || study.masks.length > 255) {
    throw new Error("Invalid study manifest.");
  }
  el("study").textContent = study.studyId;
  el<HTMLAnchorElement>("citation").href = new URL(encodeURI(study.doi), "https://doi.org/").href;
  el("license").textContent = study.license;
  return study;
}

async function getVolume(file: FileLocation) {
  const url = new URL(file.url);
  if (url.origin !== "https://s3.us-west-2.amazonaws.com" ||
      !url.pathname.startsWith("/tcia-public/data/bcbm-radiogenomics-da-rad/")) {
    throw new Error("Unsupported file location: " + file.name);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(file.name + " returned HTTP " + response.status);
  return readVolume(new Uint8Array(await response.arrayBuffer()), file.name);
}

async function main() {
  if (!navigator.gpu) throw new Error("This preview requires a browser with WebGPU enabled.");
  const study = await getStudy();
  const gpu = await initDevice();
  const host = el("views");
  const views = mountLiveViews(gpu, host, { connect: false, httpBase: location.href, wsUrl: "" });
  const store = new LocalBlobStore();
  const resize = () => views.setCells(fourUpCells(host.getBoundingClientRect()));
  new ResizeObserver(resize).observe(host);
  resize();

  status("Loading MRI…");
  const image = await getVolume(study.image);
  const { imageId } = await loadVolumeIntoScene(views.live, store, image, { name: study.studyId + " MRI" });
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => applyRowMajor(
    image.ijkToRAS, image.dims.map((n, axis) => (i & (1 << axis)) ? n - 1 : 0) as [number, number, number],
  ));
  const bounds = (fn: (...values: number[]) => number) =>
    [0, 1, 2].map((axis) => fn(...corners.map((corner) => corner[axis]))) as [number, number, number];
  views.fitVolume(bounds(Math.min), bounds(Math.max), image.ijkToRAS);

  const { window, level } = percentileWindowLevel(image.data);
  const low = Math.max(0, level - window / 2), high = level + window / 2;
  const start = low + (high - low) * 0.32;
  const top = low + (high - low) * 0.85;
  const showMri = el<HTMLInputElement>("show-mri"), opacity = el<HTMLInputElement>("opacity");
  const opacityCurve = () => [
    { value: low, opacity: 0 }, { value: start, opacity: 0 },
    { value: top, opacity: Number(opacity.value) / 100 },
    { value: high, opacity: Number(opacity.value) / 100 },
  ];
  views.live.write({ op: "put", id: "mri-transfer", node: {
    id: "mri-transfer", type: "transferFunction", scalarOpacity: opacityCurve(),
    colorStops: [{ value: low, rgba: [0.12, 0.12, 0.14] }, { value: high, rgba: [0.95, 0.95, 0.95] }],
  } });
  views.live.write({ op: "put", id: "mri-render", node: {
    id: "mri-render", type: "volumeRenderingDisplay", visible: showMri.checked,
    refs: { volume: [imageId], property: ["mri-transfer"] },
  } });
  showMri.addEventListener("change", () => {
    views.live.write({ op: "patch", id: "mri-render", path: "#/visible", value: showMri.checked });
    opacity.disabled = !showMri.checked;
  });
  opacity.addEventListener("input", () => {
    el("opacity-value").textContent = opacity.value + "%";
    views.live.write({ op: "patch", id: "mri-transfer", path: "#/scalarOpacity", value: opacityCurve() });
  });
  el<HTMLFieldSetElement>("render-controls").disabled = false;

  const labels = new Uint8Array(image.data.length);
  for (const [index, maskFile] of study.masks.entries()) {
    status("Loading mask " + (index + 1) + " of " + study.masks.length + "…");
    const mask = await getVolume(maskFile);
    if (!mask.dims.every((n, i) => n === image.dims[i]) ||
        !mask.ijkToRAS.every((n, i) => Math.abs(n - image.ijkToRAS[i]) < 0.0001)) {
      throw new Error("Mask grid differs from the MRI: " + maskFile.label);
    }
    let count = 0;
    for (let i = 0; i < mask.data.length; i++) {
      const value = mask.data[i];
      if (value === 0) continue;
      if (value !== 1 || labels[i]) throw new Error("This pilot requires binary, non-overlapping masks: " + maskFile.label);
      labels[i] = index + 1;
      count++;
    }
    if (!count) throw new Error("Empty mask: " + maskFile.label);
  }

  const { desc, blobs } = await volumeToZarr(labels, image.dims, "|u1");
  store.add(blobs);
  const segments = study.masks.map((mask, index) => ({
    labelValue: index + 1, name: mask.label, color: mask.color, visible: true,
  }));
  views.live.write({ op: "put", id: "study-masks", node: {
    type: "segmentation", id: "study-masks", name: "Study masks", frame: "RAS", dims: image.dims,
    ijkToRAS: image.ijkToRAS, zarr: desc, refs: { source: [imageId] }, segments, visible: true, opacity: 0.75,
  } });
  const controls = el<HTMLFieldSetElement>("mask-controls");
  for (const segment of segments) {
    const label = document.createElement("label"), toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = true;
    toggle.style.accentColor = "rgb(" + segment.color.map(c => Math.round(c * 255)).join(",") + ")";
    toggle.addEventListener("change", () => {
      segment.visible = toggle.checked;
      views.live.write({ op: "patch", id: "study-masks", path: "#/segments", value: segments.map(s => ({ ...s })) });
    });
    label.append(toggle, segment.name);
    controls.append(label);
  }
  controls.disabled = false;
  status("MRI and " + segments.length + " masks loaded.");
}

void main().catch((error) => status(error instanceof Error ? error.message : String(error)));
