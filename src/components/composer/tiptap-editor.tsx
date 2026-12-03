"use client";

import * as React from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import LinkExtension from "@tiptap/extension-link";
import ImageExtension from "@tiptap/extension-image";
import PlaceholderExtension from "@tiptap/extension-placeholder";
import UnderlineExtension from "@tiptap/extension-underline";
import { Table, TableRow, TableHeader, TableCell } from "@tiptap/extension-table";
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  List,
  ListOrdered,
  Quote,
  Code,
  FileCode,
  Link2,
  Image as ImageIcon,
  RotateCcw,
  Unlink,
  Table as TableIcon,
  Trash2,
  Plus,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";

const CustomImage = ImageExtension.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      style: {
        default: null,
        parseHTML: (element) => element.getAttribute("style"),
        renderHTML: (attributes) => {
          if (!attributes.style) return {};
          return { style: attributes.style };
        },
      },
      width: {
        default: null,
        parseHTML: (element) => element.getAttribute("width"),
        renderHTML: (attributes) => {
          if (!attributes.width) return {};
          return { width: attributes.width };
        },
      },
      "data-attachment-id": {
        default: null,
        parseHTML: (element) => element.getAttribute("data-attachment-id"),
        renderHTML: (attributes) => {
          if (!attributes["data-attachment-id"]) return {};
          return { "data-attachment-id": attributes["data-attachment-id"] };
        },
      },
      "data-content-id": {
        default: null,
        parseHTML: (element) => element.getAttribute("data-content-id"),
        renderHTML: (attributes) => {
          if (!attributes["data-content-id"]) return {};
          return { "data-content-id": attributes["data-content-id"] };
        },
      },
    };
  },
});

export interface MentionMember {
  userId: string;
  name: string;
  email?: string;
  image?: string | null;
}

interface TiptapEditorProps {
  contentHtml: string;
  onChange: (html: string, text: string) => void;
  placeholder?: string;
  mode?: "reply" | "note";
  onUploadImage?: (file: File) => Promise<string | null>;
  mentionMembers?: MentionMember[];
  autoFocus?: boolean;
  className?: string;
  minHeight?: string;
  showHeadings?: boolean;
}

export function TiptapEditor({
  contentHtml,
  onChange,
  placeholder = "Write a reply or paste screenshots...",
  mode = "reply",
  onUploadImage,
  mentionMembers,
  autoFocus = false,
  className,
  minHeight = "140px",
  showHeadings = false,
}: TiptapEditorProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [showTableMenu, setShowTableMenu] = React.useState(false);
  const tableMenuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (tableMenuRef.current && !tableMenuRef.current.contains(e.target as Node)) {
        setShowTableMenu(false);
      }
    };
    if (showTableMenu) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showTableMenu]);

  const [mentionState, setMentionState] = React.useState<{
    query: string;
    from: number;
    to: number;
  } | null>(null);
  const [mentionSelectedIndex, setMentionSelectedIndex] = React.useState(0);

  const filteredMentions = React.useMemo(() => {
    if (mode !== "note" || !mentionState || !mentionMembers?.length) {
      return [];
    }
    const q = mentionState.query.trim().toLowerCase();
    return mentionMembers
      .filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          (m.email && m.email.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [mode, mentionState, mentionMembers]);

  const mentionStateRef = React.useRef(mentionState);
  mentionStateRef.current = mentionState;
  const filteredMentionsRef = React.useRef(filteredMentions);
  filteredMentionsRef.current = filteredMentions;
  const mentionIndexRef = React.useRef(mentionSelectedIndex);
  mentionIndexRef.current = mentionSelectedIndex;
  const insertMentionRef = React.useRef<(member: MentionMember) => void>(() => {});

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      UnderlineExtension,
      LinkExtension.configure({
        openOnClick: false,
        HTMLAttributes: {
          class: "text-blue-600 underline cursor-pointer",
        },
      }),
      CustomImage.configure({
        inline: true,
        allowBase64: true,
      }),
      Table.configure({
        resizable: true,
        HTMLAttributes: {
          class: "border-collapse border border-slate-300 my-2 w-full text-xs",
        },
      }),
      TableRow,
      TableHeader,
      TableCell,
      PlaceholderExtension.configure({
        placeholder,
      }),
    ],
    content: contentHtml,
    autofocus: autoFocus,
    editorProps: {
      attributes: {
        class: cn(
          "prose prose-sm max-w-none focus:outline-none p-3 text-xs text-slate-800",
          mode === "note" ? "bg-amber-50/20" : "bg-white"
        ),
        style: `min-height: ${minHeight};`,
      },
      handlePaste: (view, event) => {
        const items = event.clipboardData?.items;
        if (!items || !onUploadImage) return false;

        for (let i = 0; i < items.length; i++) {
          if (items[i].type.indexOf("image") !== -1) {
            const file = items[i].getAsFile();
            if (file) {
              event.preventDefault();
              onUploadImage(file).then((url) => {
                if (url && editor) {
                  editor.chain().focus().setImage({ src: url }).run();
                }
              });
              return true;
            }
          }
        }
        return false;
      },
      handleKeyDown: (_view, event) => {
        const activeMention = mentionStateRef.current;
        const candidates = filteredMentionsRef.current;
        if (!activeMention || candidates.length === 0) return false;

        if (event.key === "ArrowDown") {
          event.preventDefault();
          setMentionSelectedIndex((prev) => (prev + 1) % candidates.length);
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setMentionSelectedIndex(
            (prev) => (prev - 1 + candidates.length) % candidates.length
          );
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          const chosen = candidates[mentionIndexRef.current] || candidates[0];
          if (chosen) {
            insertMentionRef.current(chosen);
          }
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setMentionState(null);
          return true;
        }
        return false;
      },
      handleDrop: (view, event) => {
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0 || !onUploadImage) return false;

        const file = files[0];
        if (file.type.startsWith("image/")) {
          event.preventDefault();
          onUploadImage(file).then((url) => {
            if (url && editor) {
              editor.chain().focus().setImage({ src: url }).run();
            }
          });
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      const text = editor.getText();
      onChange(html === "<p></p>" ? "" : html, text);

      if (mode === "note" && mentionMembers && mentionMembers.length > 0) {
        const { from } = editor.state.selection;
        const textBefore = editor.state.doc.textBetween(
          Math.max(0, from - 60),
          from,
          "\n",
          "\0"
        );
        const match = textBefore.match(/(?:^|[\s\u00A0])@([a-zA-Z0-9._-]*)$/);
        if (match) {
          const query = match[1] || "";
          setMentionState({
            query,
            from: from - query.length - 1,
            to: from,
          });
          setMentionSelectedIndex(0);
        } else {
          setMentionState(null);
        }
      } else {
        setMentionState(null);
      }
    },
  });

  const insertMention = React.useCallback(
    (member: MentionMember) => {
      if (!editor || !mentionStateRef.current) return;
      const { from, to } = mentionStateRef.current;
      const safeName = member.name.replace(/[<>&"]/g, "");
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContent(
          `<a href="#mention:${member.userId}">@${safeName}</a>&nbsp;`
        )
        .run();
      setMentionState(null);
    },
    [editor]
  );
  insertMentionRef.current = insertMention;

  // Sync external content changes (e.g. template inserted or draft restored)
  React.useEffect(() => {
    if (!editor) return;
    const currentHtml = editor.getHTML();
    if (contentHtml !== currentHtml && (contentHtml || currentHtml !== "<p></p>")) {
      editor.commands.setContent(contentHtml || "<p></p>", { emitUpdate: false });
    }
  }, [contentHtml, editor]);

  const handleSetLink = () => {
    if (!editor) return;
    const previousUrl = editor.getAttributes("link").href;
    const url = window.prompt("Enter destination URL:", previousUrl);

    if (url === null) return;
    if (url === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    const cleanUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: cleanUrl })
      .run();
  };

  const handleImageFileSelect = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !editor || !onUploadImage) return;

    const url = await onUploadImage(file);
    if (url) {
      editor.chain().focus().setImage({ src: url }).run();
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  if (!editor) return null;

  return (
    <div
      className={cn(
        "flex flex-col rounded border transition-colors",
        mode === "note"
          ? "border-amber-300 bg-amber-50/10 focus-within:border-amber-400 focus-within:ring-1 focus-within:ring-amber-300"
          : "border-slate-200 bg-white focus-within:border-blue-400 focus-within:ring-1 focus-within:ring-blue-300",
        className
      )}
    >
      {/* Editor Toolbar */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-0.5 border-b px-2.5 py-1.5 text-slate-600 select-none",
          mode === "note"
            ? "border-amber-200 bg-amber-100/50"
            : "border-slate-100 bg-slate-50/70"
        )}
      >
        {showHeadings && (
          <>
            <button
              type="button"
              onClick={() =>
                editor.chain().focus().toggleHeading({ level: 2 }).run()
              }
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px] font-bold text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
                editor.isActive("heading", { level: 2 }) &&
                  "bg-slate-200 text-blue-600"
              )}
              title="Heading 2"
            >
              H2
            </button>
            <button
              type="button"
              onClick={() =>
                editor.chain().focus().toggleHeading({ level: 3 }).run()
              }
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px] font-bold text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
                editor.isActive("heading", { level: 3 }) &&
                  "bg-slate-200 text-blue-600"
              )}
              title="Heading 3"
            >
              H3
            </button>
            <div className="mx-1 h-3.5 w-[1px] bg-slate-300" />
          </>
        )}

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("bold") && "bg-slate-200 text-blue-600 font-bold"
          )}
          title="Bold (Ctrl+B)"
        >
          <Bold className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("italic") && "bg-slate-200 text-blue-600"
          )}
          title="Italic (Ctrl+I)"
        >
          <Italic className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("underline") && "bg-slate-200 text-blue-600"
          )}
          title="Underline (Ctrl+U)"
        >
          <UnderlineIcon className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleStrike().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("strike") && "bg-slate-200 text-blue-600"
          )}
          title="Strikethrough"
        >
          <Strikethrough className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-3.5 w-[1px] bg-slate-300" />

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("bulletList") && "bg-slate-200 text-blue-600"
          )}
          title="Bullet list"
        >
          <List className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("orderedList") && "bg-slate-200 text-blue-600"
          )}
          title="Numbered list"
        >
          <ListOrdered className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("blockquote") && "bg-slate-200 text-blue-600"
          )}
          title="Quote"
        >
          <Quote className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-3.5 w-[1px] bg-slate-300" />

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleCode().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("code") && "bg-slate-200 text-blue-600"
          )}
          title="Inline code"
        >
          <Code className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("codeBlock") && "bg-slate-200 text-blue-600"
          )}
          title="Code block"
        >
          <FileCode className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-3.5 w-[1px] bg-slate-300" />

        <button
          type="button"
          onClick={handleSetLink}
          className={cn(
            "rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
            editor.isActive("link") && "bg-slate-200 text-blue-600"
          )}
          title="Insert Link"
        >
          <Link2 className="h-3.5 w-3.5" />
        </button>

        {editor.isActive("link") && (
          <button
            type="button"
            onClick={() => editor.chain().focus().unsetLink().run()}
            className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-red-600"
            title="Remove Link"
          >
            <Unlink className="h-3.5 w-3.5" />
          </button>
        )}

        {onUploadImage && (
          <>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              title="Insert Image / Screenshot"
            >
              <ImageIcon className="h-3.5 w-3.5" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleImageFileSelect}
            />
          </>
        )}

        {/* Table Operations Dropdown */}
        <div className="relative inline-block" ref={tableMenuRef}>
          <button
            type="button"
            onClick={() => setShowTableMenu((prev) => !prev)}
            className={cn(
              "flex items-center gap-0.5 rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
              editor.isActive("table") && "bg-slate-200 text-blue-600"
            )}
            title="Table options"
          >
            <TableIcon className="h-3.5 w-3.5" />
            <ChevronDown className="h-2.5 w-2.5 opacity-60" />
          </button>

          {showTableMenu && (
            <div className="absolute left-0 top-full mt-1 z-30 w-44 rounded-md border border-slate-200 bg-white py-1 shadow-lg ring-1 ring-slate-900/5 text-xs">
              {!editor.isActive("table") ? (
                <button
                  type="button"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                      .run();
                    setShowTableMenu(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100"
                >
                  <Plus className="h-3.5 w-3.5 text-blue-600" />
                  Insert 3×3 Table
                </button>
              ) : (
                <div className="flex flex-col py-0.5">
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Table Controls
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().addRowBefore().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-slate-700 hover:bg-slate-100"
                  >
                    Add Row Above
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().addRowAfter().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-slate-700 hover:bg-slate-100"
                  >
                    Add Row Below
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().deleteRow().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-red-600 hover:bg-red-50"
                  >
                    Delete Row
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().addColumnBefore().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-slate-700 hover:bg-slate-100"
                  >
                    Add Column Left
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().addColumnAfter().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-slate-700 hover:bg-slate-100"
                  >
                    Add Column Right
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().deleteColumn().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-red-600 hover:bg-red-50"
                  >
                    Delete Column
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().toggleHeaderRow().run();
                      setShowTableMenu(false);
                    }}
                    className="px-3 py-1 text-left text-slate-700 hover:bg-slate-100"
                  >
                    Toggle Header Row
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().deleteTable().run();
                      setShowTableMenu(false);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1 text-left text-red-600 hover:bg-red-50 font-medium"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete Table
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Inline image selection controls */}
        {editor && editor.isActive("image") && (
          <div className="flex items-center gap-1.5 ml-1 px-2 py-0.5 bg-blue-50 border border-blue-200 rounded text-[11px] text-blue-900 animate-in fade-in">
            <span className="text-[10px] text-slate-500 font-medium">Image:</span>
            <button
              type="button"
              onClick={() =>
                editor
                  .chain()
                  .focus()
                  .updateAttributes("image", {
                    style: "width: 25%; max-width: 100%; height: auto;",
                  })
                  .run()
              }
              className="px-1.5 py-0.5 rounded bg-white border border-blue-200 hover:bg-blue-100 text-[10px]"
            >
              25%
            </button>
            <button
              type="button"
              onClick={() =>
                editor
                  .chain()
                  .focus()
                  .updateAttributes("image", {
                    style: "width: 50%; max-width: 100%; height: auto;",
                  })
                  .run()
              }
              className="px-1.5 py-0.5 rounded bg-white border border-blue-200 hover:bg-blue-100 text-[10px]"
            >
              50%
            </button>
            <button
              type="button"
              onClick={() =>
                editor
                  .chain()
                  .focus()
                  .updateAttributes("image", {
                    style: "width: 100%; max-width: 100%; height: auto;",
                  })
                  .run()
              }
              className="px-1.5 py-0.5 rounded bg-white border border-blue-200 hover:bg-blue-100 text-[10px]"
            >
              100%
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteSelection().run()}
              className="ml-0.5 px-1.5 py-0.5 rounded bg-red-50 text-red-600 hover:bg-red-100 text-[10px] flex items-center gap-1"
              title="Remove image"
            >
              <Trash2 className="h-2.5 w-2.5" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() =>
            editor.chain().focus().clearNodes().unsetAllMarks().run()
          }
          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 ml-auto"
          title="Clear formatting"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      </div>

      {/* Editor Content Area + @mention Autocomplete */}
      <div className="relative">
        <EditorContent editor={editor} />

        {mode === "note" && mentionState && filteredMentions.length > 0 && (
          <div className="absolute left-3 bottom-2 z-30 w-64 rounded-lg border border-slate-200 bg-white py-1 shadow-lg ring-1 ring-slate-900/5">
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Mention Teammate
            </div>
            <div className="max-h-44 overflow-y-auto">
              {filteredMentions.map((member, idx) => (
                <button
                  key={member.userId}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(member);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer",
                    idx === mentionSelectedIndex
                      ? "bg-blue-50 text-blue-900"
                      : "text-slate-700 hover:bg-slate-50"
                  )}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[10px] font-bold text-blue-700 overflow-hidden">
                    {member.image ? (
                      <img
                        src={member.image}
                        alt={member.name}
                        className="h-5 w-5 rounded-full object-cover"
                      />
                    ) : (
                      member.name.slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{member.name}</div>
                    {member.email && (
                      <div className="truncate text-[10px] text-slate-400">
                        {member.email}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

