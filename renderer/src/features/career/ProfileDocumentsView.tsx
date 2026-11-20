import {AtsMatch,resumePlainText} from "./AtsMatch";
import { useEffect, useState } from "react";
import type { ProfileDocument } from "../../../../shared/career";
import type { Perform } from "./SheetSetup";
import { profilePreviewHtml } from "../../../../shared/careerProfilePreview";
export function ProfileDocumentsView({
  profileId,
  busy,
  perform,
  refresh,
  editingEnabled = true,
}: {
  profileId: string;
  busy: boolean;
  editingEnabled?: boolean;
  perform: Perform;
  refresh: () => Promise<void>;
}) {
  const [documents, setDocuments] = useState<ProfileDocument[]>([]),
    [selected, setSelected] = useState(""),
    [name, setName] = useState(""),
    [content, setContent] = useState<{
      kind: "html" | "pdf";
      value: string;
      notice?: string;
    }>(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const current = documents.find((d) => d.id === selected);
  const reload = async (prefer?: string) => {
    const docs = await window.desktop.careerProfileDocuments(profileId);
    setDocuments(docs);
    setSelected((id) =>
      docs.some((d) => d.id === (prefer || id))
        ? prefer || id
        : docs[0]?.id || "",
    );
    return docs;
  };
  useEffect(() => {
    let active = true;
    setLoading(true);
    window.desktop
      .careerProfileDocuments(profileId)
      .then((docs) => {
        if (!active) return;
        setDocuments(docs);
        setSelected(docs[0]?.id || "");
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profileId]);
  useEffect(() => {
    setName(current?.name || "");
  }, [current?.id, current?.name]);
  useEffect(() => {
    let active = true;
    setContent(undefined);
    setError("");
    if (!selected) return;
    setLoading(true);
    window.desktop
      .careerReadProfileDocument(profileId, selected)
      .then((result) => {
        if (!active) return;
        setContent({
          kind: result.kind,
          value: result.content,
          notice: result.notice,
        });
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profileId, selected]);
  return (
    <section>
      <div className="native-section-heading">
        <div>
          <h3>Profile documents</h3>
          <p>
            Add saved profiles, resumes or other HTML and PDF documents. Select
            a name to preview it.
          </p>
        </div>
        <button
          disabled={busy || !editingEnabled}
          onClick={() =>
            void perform("Documents added.", async () => {
              let added: ProfileDocument[] = [];
              try {
                added =
                  await window.desktop.careerImportProfileDocuments(profileId);
              } finally {
                await reload(added[0]?.id);
                await refresh();
              }
            })
          }
        >
          Add HTML / PDF files
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="profile-documents-layout">
        <div
          className="profile-document-tabs"
          role="tablist"
          aria-label="Saved profile documents"
        >
          {documents.map((doc) => (
            <button
              key={doc.id}
              role="tab"
              id={"profile-document-" + doc.id}
              aria-controls={"profile-document-panel-" + profileId}
              aria-selected={selected === doc.id}
              tabIndex={selected === doc.id ? 0 : -1}
              title={doc.name}
              onKeyDown={(e) => {
                const index = documents.findIndex((item) => item.id === doc.id);
                const next =
                  e.key === "ArrowRight"
                    ? (index + 1) % documents.length
                    : e.key === "ArrowLeft"
                      ? (index - 1 + documents.length) % documents.length
                      : e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? documents.length - 1
                          : -1;
                if (next < 0) return;
                e.preventDefault();
                setSelected(documents[next].id);
                document
                  .getElementById("profile-document-" + documents[next].id)
                  ?.focus();
              }}
              className={selected === doc.id ? "selected" : ""}
              onClick={() => setSelected(doc.id)}
            >
              <span>{doc.name}</span>
              <small>{doc.kind.toUpperCase()}</small>
            </button>
          ))}
          {!documents.length && !loading && <p>No documents yet.</p>}
        </div>
        <div
          className="profile-document-viewer"
          role="tabpanel"
          id={"profile-document-panel-" + profileId}
          aria-labelledby={
            current ? "profile-document-" + current.id : undefined
          }
        >
          {current && (
            <>
              <div className="native-section-heading">
                <label>
                  Document name
                  <input
                    aria-label="Profile document name"
                    disabled={busy || !editingEnabled}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    onBlur={() => {
                      if (!editingEnabled) return;
                      const clean = name.trim();
                      if (!clean || clean === current.name) {
                        setName(current.name);
                        return;
                      }
                      void perform("Document renamed.", async () => {
                        try {
                          setDocuments(
                            await window.desktop.careerRenameProfileDocument(
                              profileId,
                              current.id,
                              clean,
                            ),
                          );
                          await refresh();
                        } catch (e) {
                          setName(current.name);
                          throw e;
                        }
                      });
                    }}
                  />
                </label>
                <div className="button-row">
                  <button
                    type="button"
                    disabled={busy}
                    title="Save a copy of the original imported HTML or PDF"
                    onClick={() =>
                      void perform("", async () => {
                        const saved =
                          await window.desktop.careerDownloadProfileDocument(
                            profileId,
                            current.id,
                          );
                        return saved ? "Document downloaded." : undefined;
                      })
                    }
                  >
                    Download
                  </button>
                  <button
                    disabled={busy || !editingEnabled}
                    onClick={() => {
                      if (
                        window.confirm(
                          'Remove "' +
                            current.name +
                            '" from this profile? The original file will be kept.',
                        )
                      )
                        void perform("Document removed.", async () => {
                          setDocuments(
                            await window.desktop.careerRemoveProfileDocument(
                              profileId,
                              current.id,
                            ),
                          );
                          await reload();
                          await refresh();
                        });
                    }}
                  >
                    Remove document
                  </button>
                </div>
              </div>
              {current.warnings.map((warning) => (
                <p className="warning-text" key={warning}>
                  {warning}
                </p>
              ))}
            </>
          )}
          {loading && (
            <p role="status">
              <span className="career-spinner" />
              Loading document...
            </p>
          )}
          {!loading && content?.notice && (
            <p className="warning-text" role="status">
              {content.notice}
            </p>
          )}
          {!loading && content?.kind === "html" && (
            <iframe
              title="Profile document preview"
              sandbox=""
              srcDoc={profilePreviewHtml(content.value)}
            />
          )}
          {!loading && content?.kind === "pdf" && (
            <iframe title="Profile document preview" src={content.value} />
          )}
        </div>
      </div>
      <AtsMatch key={selected} resume={content?.kind==="html"?resumePlainText(content.value):""}/>
    </section>
  );
}
