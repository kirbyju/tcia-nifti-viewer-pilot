# TCIA NIfTI viewer pilot

Standalone browser preview for the public BCBM-RadioGenomics MRI and masks in TCIA's AWS bucket. Launch with `?study=BCBM-RadioGenomics-0-0`. The study manifest is under `studies/` and identifies the source image and masks explicitly. The browser fetches them directly from S3 and renders them with WebGPU.

The pilot verifies grid agreement and accepts binary, non-overlapping masks on the source image grid. It is a research preview of one study, independent of the TCIA metadata release and Participant Explorer deployment.

Run `bash build.sh` and serve `_site` over HTTPS or localhost. The build pins SlicerLive to `7adc29e5c5cb80d64ab99ef28e682cecfa71b4ef`. GitHub Actions publishes the static build to Pages.

- Dataset [BCBM-RadioGenomics](https://doi.org/10.7937/rrse-w278), CC BY 4.0, TCIA public download 50097
- Browser renderer [SlicerLive](https://github.com/pieper/SlicerLive), Apache 2.0
- [TCIA branding assets](https://www.cancerimagingarchive.net/branding/)
