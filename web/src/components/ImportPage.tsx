import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  getImportReport,
  listImports,
  uploadImportJob,
  type ImportJobRecord,
} from "../api/modules";

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export default function ImportPage() {
  const [jobs, setJobs] = useState<ImportJobRecord[]>([]);
  const [selectedJob, setSelectedJob] = useState<ImportJobRecord | null>(null);
  const [fileName, setFileName] = useState("kashvi_stock_upload.csv");
  const [csvText, setCsvText] = useState("");
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function refreshJobs() {
    try {
      const list = await listImports();
      setJobs(list);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to load import jobs.");
    }
  }

  useEffect(() => {
    void refreshJobs();
  }, []);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const buffer = await file.arrayBuffer();
    setFileBase64(arrayBufferToBase64(buffer));
    setCsvText("");
  }

  async function pollUntilSettled(jobId: string): Promise<ImportJobRecord> {
    let report = await getImportReport(jobId);
    const deadline = Date.now() + 20_000;
    while (
      (report.status === "QUEUED" || report.status === "PROCESSING") &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      report = await getImportReport(jobId);
    }
    return report;
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const job = await uploadImportJob({
        fileName,
        ...(fileBase64 ? { contentBase64: fileBase64 } : { csvText }),
      });
      if (job.status === "QUEUED" || job.status === "PROCESSING") {
        setStatusMessage(`Import job queued (${job.id}); waiting for BullMQ worker...`);
      }
      const report = await pollUntilSettled(job.id);
      if (report.status === "COMPLETED") {
        const dupNote = report.duplicateOfJobId ? " (duplicate file — idempotent no-op)" : "";
        setStatusMessage(
          `Import completed${dupNote}: ${report.loadedAsIsCount} as-is, ${report.loadedCorrectedCount} corrected, ${report.skippedCount} skipped.`,
        );
      } else if (report.status === "FAILED") {
        setError(`Import job failed${report.errorMessage ? `: ${report.errorMessage}` : "."}`);
      } else {
        setStatusMessage(`Import job ${report.status.toLowerCase()} (${report.id}). Click 'View Report' to refresh.`);
      }
      setSelectedJob(report);
      await refreshJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function inspectJob(jobId: string) {
    try {
      const report = await getImportReport(jobId);
      setSelectedJob(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load row report.");
    }
  }

  return (
    <main className="page-content">
      <section className="page-heading">
        <div>
          <p className="eyebrow">BULLMQ DATA LOADER / NORMALISATION</p>
          <h1>Upload client stock spreadsheets safely.</h1>
          <p className="heading-copy">
            Normalizes style codes, colours (MRN/Mehroon → Maroon), sizes (Free, 2XL → XXL; keeps 38–44 separate), MRPs, dd-mm-yy dates, rejects negative stock, and is idempotent on repeat upload.
          </p>
        </div>
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <div className="status-banner" role="status">{statusMessage}</div>}

      <section className="workspace-split">
        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">01 / UPLOAD .XLSX OR CSV</p>
              <h3>Start import job</h3>
            </div>
          </div>
          <form className="stacked-form" onSubmit={handleUpload}>
            <label>
              <span>Spreadsheet File (.xlsx / .csv)</span>
              <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void handleFileSelect(e)} />
            </label>
            <label>
              <span>Or Paste CSV Rows</span>
              <textarea
                rows={6}
                placeholder="STYLE_CD,DESC,CLR,SZ,SEASON,MRP,S1,S2,S3,S4,S5,OUT,GDN,SUPP,RCPT_DT"
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setFileBase64(null);
                }}
              />
            </label>
            <button className="primary-btn" type="submit" disabled={busy || (!fileBase64 && !csvText.trim())}>
              {busy ? "Processing..." : "Run Import Job"}
            </button>
          </form>
        </article>

        <article className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">02 / IMPORT HISTORY</p>
              <h3>Past runs & idempotency</h3>
            </div>
            <button type="button" className="secondary-btn" onClick={() => void refreshJobs()}>
              Refresh
            </button>
          </div>
          <div className="line-list">
            {jobs.map((job) => (
              <div key={job.id} className="line-row-card">
                <div>
                  <strong>{job.fileName} · {job.status}</strong>
                  <small>
                    As-Is: {job.loadedAsIsCount} · Corrected: {job.loadedCorrectedCount} · Skipped: {job.skippedCount}
                    {job.duplicateOfJobId ? " · Idempotent duplicate" : ""}
                  </small>
                </div>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => void inspectJob(job.id)}
                >
                  View Report
                </button>
              </div>
            ))}
          </div>
        </article>
      </section>

      {selectedJob?.rows && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">ROW-BY-ROW REPORT · {selectedJob.status}</p>
              <h3>
                {selectedJob.fileName} ({selectedJob.rows.length} rows)
              </h3>
              <p className="heading-copy">
                As-Is: {selectedJob.loadedAsIsCount} · Corrected: {selectedJob.loadedCorrectedCount} · Skipped: {selectedJob.skippedCount}
                {selectedJob.duplicateOfJobId ? " · Idempotent repeat (no duplicate movements posted)" : ""}
              </p>
            </div>
          </div>
          <div className="stock-grid-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Raw Style</th>
                  <th>Clean Style</th>
                  <th>Colour</th>
                  <th>Size</th>
                  <th>Outcome</th>
                  <th>Details / Corrections</th>
                </tr>
              </thead>
              <tbody>
                {selectedJob.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.rowNumber}</td>
                    <td>{row.rawStyleCode}</td>
                    <td>{row.normalizedStyleCode ?? "—"}</td>
                    <td>{row.rawColour ?? "—"} → {row.normalizedColour ?? "—"}</td>
                    <td>{row.rawSize ?? "—"} → {row.normalizedSize ?? "—"}</td>
                    <td><span className="quiet-tag">{row.outcome}</span></td>
                    <td>
                      {row.reason ??
                        (row.correctionsApplied && row.correctionsApplied.length > 0
                          ? row.correctionsApplied.join("; ")
                          : "Clean")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
