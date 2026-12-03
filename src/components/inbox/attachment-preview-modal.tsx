"use client";

import * as React from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  FileText,
  FileArchive,
  FileCode,
  File as FileIcon,
} from "lucide-react";

export interface PreviewableAttachment {
  id?: string;
  name: string;
  size?: number;
  contentType?: string;
  signedUrl?: string;
}

interface AttachmentPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  attachments: PreviewableAttachment[];
  initialIndex?: number;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function isImage(att: PreviewableAttachment): boolean {
  if (att.contentType?.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(att.name);
}

function isPdf(att: PreviewableAttachment): boolean {
  if (att.contentType === "application/pdf") return true;
  return /\.pdf$/i.test(att.name);
}

function getFileIcon(att: PreviewableAttachment) {
  const name = att.name.toLowerCase();
  if (/\.(zip|tar|gz|rar|7z)$/.test(name)) {
    return <FileArchive className="h-16 w-16 text-amber-500" />;
  }
  if (/\.(json|js|ts|tsx|jsx|html|css|py|sh)$/.test(name)) {
    return <FileCode className="h-16 w-16 text-emerald-500" />;
  }
  if (/\.(doc|docx|txt|rtf|odt)$/.test(name)) {
    return <FileText className="h-16 w-16 text-blue-500" />;
  }
  return <FileIcon className="h-16 w-16 text-slate-400" />;
}

export function AttachmentPreviewModal({
  isOpen,
  onClose,
  attachments,
  initialIndex = 0,
}: AttachmentPreviewModalProps) {
  const [currentIndex, setCurrentIndex] = React.useState(initialIndex);
  const [zoom, setZoom] = React.useState(1);

  React.useEffect(() => {
    setCurrentIndex(initialIndex);
    setZoom(1);
  }, [initialIndex, isOpen]);

  const current = attachments[currentIndex];

  React.useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setCurrentIndex((prev) => (prev > 0 ? prev - 1 : prev));
        setZoom(1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setCurrentIndex((prev) =>
          prev < attachments.length - 1 ? prev + 1 : prev
        );
        setZoom(1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, attachments.length, onClose]);

  if (!isOpen || !current) return null;

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < attachments.length - 1;
  const isImg = isImage(current);
  const isDocPdf = isPdf(current);

  const handleZoomIn = () => setZoom((z) => Math.min(3, z + 0.25));
  const handleZoomOut = () => setZoom((z) => Math.max(0.5, z - 0.25));
  const handleResetZoom = () => setZoom(1);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/85 backdrop-blur-sm animate-in fade-in select-none">
      {/* Top Bar */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4 text-white">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{current.name}</p>
            <p className="text-[11px] text-slate-400">
              {formatBytes(current.size)}
              {attachments.length > 1 &&
                ` • ${currentIndex + 1} of ${attachments.length}`}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2">
          {isImg && (
            <div className="flex items-center gap-1 border-r border-slate-700 pr-2 mr-1">
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= 0.5}
                className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                title="Zoom Out"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="w-10 text-center text-xs text-slate-400">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= 3}
                className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                title="Zoom In"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                title="Reset Zoom"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {current.signedUrl && (
            <a
              href={current.signedUrl}
              download={current.name}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            title="Close (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Preview Container */}
      <div className="relative flex-1 flex items-center justify-center p-4 overflow-hidden">
        {/* Navigation arrows */}
        {hasPrev && (
          <button
            type="button"
            onClick={() => {
              setCurrentIndex((prev) => prev - 1);
              setZoom(1);
            }}
            className="absolute left-4 z-20 rounded-full bg-slate-900/80 p-2.5 text-white hover:bg-slate-800 transition-colors shadow-lg"
            title="Previous attachment (Left Arrow)"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        {hasNext && (
          <button
            type="button"
            onClick={() => {
              setCurrentIndex((prev) => prev + 1);
              setZoom(1);
            }}
            className="absolute right-4 z-20 rounded-full bg-slate-900/80 p-2.5 text-white hover:bg-slate-800 transition-colors shadow-lg"
            title="Next attachment (Right Arrow)"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}

        {/* Content Viewer */}
        <div className="h-full w-full flex items-center justify-center overflow-auto">
          {isImg ? (
            <div
              className="transition-transform duration-150 flex items-center justify-center max-h-full max-w-full"
              style={{ transform: `scale(${zoom})` }}
            >
              <img
                src={current.signedUrl}
                alt={current.name}
                className="max-h-[82vh] max-w-[85vw] object-contain rounded shadow-2xl"
              />
            </div>
          ) : isDocPdf ? (
            <div className="h-full w-full max-w-5xl rounded-lg bg-white overflow-hidden shadow-2xl">
              <iframe
                src={current.signedUrl}
                title={current.name}
                className="h-full w-full border-0"
              />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/90 p-8 text-center max-w-md shadow-2xl">
              {getFileIcon(current)}
              <h3 className="mt-4 text-base font-semibold text-white">
                {current.name}
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                {formatBytes(current.size)}
              </p>
              <p className="mt-2 text-xs text-slate-400 max-w-xs">
                This file format cannot be previewed directly in the browser.
              </p>
              {current.signedUrl && (
                <a
                  href={current.signedUrl}
                  download={current.name}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-5 flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 transition-colors shadow"
                >
                  <Download className="h-4 w-4" />
                  Download File
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
