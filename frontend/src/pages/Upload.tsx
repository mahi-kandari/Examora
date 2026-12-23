import { useEffect, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { doc, onSnapshot } from "firebase/firestore";
import { ArrowLeft, FileUp, FolderOpen, X } from "lucide-react";
import Screen from "../components/Screen";
import {
  Button,
  ErrorState,
  ProgressIndicator,
} from "../components/design/DesignSystem";
import { db } from "../services/firebase";
import { uploadFile } from "../services/exam";

type Status = "idle" | "uploading" | "error";
type ErrorSource = "upload" | "processing" | "connection" | null;

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);

function isSupportedFile(file: File): boolean {
  const extension = file.name.split(".").pop()?.toLowerCase();
  return ACCEPTED_TYPES.has(file.type)
    || (!file.type && ["pdf", "jpg", "jpeg", "png"].includes(extension || ""));
}

function getFileTypeLabel(file: File): string {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "pdf") return "PDF";
  if (extension === "png") return "PNG";
  if (extension === "jpg" || extension === "jpeg") return "JPG";
  return "File";
}

const Upload: React.FC = () => {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [uploadPhase, setUploadPhase] = useState<"transferring" | "processing">("transferring");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [errorSource, setErrorSource] = useState<ErrorSource>(null);
  const [dragActive, setDragActive] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [watchAttempt, setWatchAttempt] = useState(0);

  useEffect(() => {
    if (!processingId || status !== "uploading") return;

    return onSnapshot(
      doc(db, "exams", processingId),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        if (data.status === "completed") {
          window.setTimeout(() => {
            navigate(`/confirm/${processingId}`, {
              state: { exam: { ...data, id: processingId } },
            });
          }, 350);
        } else if (data.status === "error") {
          setStatus("error");
          setErrorSource("processing");
          setErrorMessage(typeof data.error_message === "string"
            ? data.error_message
            : "We couldn't read this document. Try a clear photo or PDF.");
        }
      },
      (cause) => {
        console.error("Failed to watch uploaded exam processing:", cause);
        setStatus("error");
        setErrorSource("connection");
        setErrorMessage("We lost the connection while checking your upload. You can try checking its status again.");
      }
    );
  }, [processingId, status, watchAttempt, navigate]);

  const runUpload = async (file: File) => {
    setSelectedFile(file);
    setStatus("uploading");
    setUploadPhase("transferring");
    setProgress(null);
    setErrorSource(null);
    setErrorMessage("");
    setProcessingId(null);

    try {
      const response = await uploadFile(file, (percent: number | null) => setProgress(percent));
      if (typeof response?.id !== "string" || !response.id) {
        throw new Error("The upload service didn't return an exam ID.");
      }
      setUploadPhase("processing");
      setProgress(null);
      setProcessingId(response.id);
    } catch (cause) {
      console.error("Failed to upload admit card:", cause);
      setStatus("error");
      setErrorSource("upload");
      setErrorMessage(!navigator.onLine
        ? "There's no internet connection. Check your connection and choose the file again."
        : cause instanceof Error && cause.message === "Network Error"
          ? "We couldn't connect to the upload service. Check your connection and try again."
          : cause instanceof Error
            ? cause.message
            : "We couldn't upload this file. Please try again.");
    }
  };

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setErrorMessage("");

    if (!isSupportedFile(file)) {
      setStatus("error");
      setErrorSource("upload");
      setErrorMessage("Choose a PDF, JPG or PNG file.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setStatus("error");
      setErrorSource("upload");
      setErrorMessage("This file is larger than 10 MB. Choose a smaller file.");
      return;
    }

    void runUpload(file);
  };

  const retryStatusCheck = () => {
    if (!processingId) return;
    setStatus("uploading");
    setUploadPhase("processing");
    setProgress(null);
    setErrorSource(null);
    setErrorMessage("");
    setWatchAttempt((attempt) => attempt + 1);
  };

  const chooseAnotherFile = () => {
    setStatus("idle");
    setSelectedFile(null);
    setProcessingId(null);
    setProgress(null);
    setErrorSource(null);
    setErrorMessage("");
    if (inputRef.current) inputRef.current.value = "";
    inputRef.current?.click();
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    handleFiles(event.dataTransfer.files);
  };

  const isUploading = status === "uploading";

  return (
    <Screen className="examora-upload-page">
      <header className="examora-page-header">
        <Button
          variant="ghost"
          className="examora-back-button"
          aria-label="Back to home"
          onClick={() => navigate("/home")}
        >
          <ArrowLeft size={19} aria-hidden="true" />
          <span>Back</span>
        </Button>
        <span className="examora-upload-step">ADMIT CARD</span>
      </header>
      <input
        ref={inputRef}
        className="examora-visually-hidden"
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        onChange={(event) => handleFiles(event.target.files)}
        aria-label="Select admit card file"
      />

      <section className="examora-upload-intro">
        <h1>Scan Admit Card</h1>
        <p>We’ll read the reporting time, centre and documents from your admit card. You’ll check everything before we make your plan.</p>
      </section>

      {status === "idle" && (
        <>
          <div
            className={`examora-dropzone${dragActive ? " is-active" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Choose an admit card PDF, JPG or PNG"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDrop}
          >
            <span className="examora-dropzone__icon"><FolderOpen size={27} aria-hidden="true" /></span>
            <strong>Drop your admit card here</strong>
            <span>PDF, JPG or PNG, up to 10 MB.<br />A clear, straight-on photo works best.</span>
            <span className="examora-dropzone__button">Choose a file</span>
          </div>
          <aside className="examora-upload-info">
            <FileUp size={18} aria-hidden="true" />
            <p><strong>On your phone?</strong> Tap “Choose a file” to take a photo or pick one from your gallery. On desktop, you can also drag the file in.</p>
          </aside>
        </>
      )}

      {isUploading && (
        <section className="examora-upload-progress" aria-label="Upload progress">
          <div className="examora-upload-progress__top">
            <span className="examora-upload-progress__icon"><FileUp size={21} aria-hidden="true" /></span>
            <div className="examora-upload-progress__file">
              <strong>{selectedFile?.name}</strong>
              <span>{selectedFile ? `${getFileTypeLabel(selectedFile)} · ${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB` : ""}</span>
            </div>
            <button
              type="button"
              className="examora-icon-button"
              onClick={() => navigate("/home")}
              aria-label="Leave upload screen"
              title="Leave upload screen"
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>
          <ProgressIndicator
            currentStep={progress ?? 0}
            totalSteps={100}
            label={uploadPhase === "transferring" ? "File upload progress" : "Document processing"}
            valueText={uploadPhase === "transferring" && progress !== null
              ? `${progress}%`
              : uploadPhase === "transferring" ? "Uploading" : "Processing"}
            indeterminate={progress === null}
          />
          <p className="examora-upload-progress__status" role="status">
            {uploadPhase === "transferring" ? "Uploading your admit card…" : "Reading your document and preparing its details…"}
          </p>
          <p className="examora-upload-progress__notice">
            Leaving this screen won’t stop processing already sent to the service.
          </p>
        </section>
      )}

      {status === "error" && (
        <div className="examora-upload-error">
          <ErrorState
            title={errorSource === "processing" ? "This document couldn't be read" : "Upload interrupted"}
            message={errorMessage}
            illustration={<img src="/design-assets/illustrations/folder.svg" alt="" />}
            onRetry={errorSource === "connection" && processingId ? retryStatusCheck : undefined}
            retryLabel="Check status again"
            secondaryAction={
              <Button variant="secondary" onClick={chooseAnotherFile}>
                Choose another file
              </Button>
            }
          />
        </div>
      )}

      <p className="examora-upload-privacy">
        Your document is only used to build your exam plan.
      </p>
    </Screen>
  );
};

export default Upload;
