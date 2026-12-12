import { useState, useEffect, useRef } from "react";
import { IconFolder } from "./Icons";

interface Props {
  workspaces: { uri: string; name: string }[];
  selected: string;
  onSelect: (uri: string) => void;
  onAddCustom?: (rawPath: string) => void;
}

export function WorkspaceSelector({
  workspaces,
  selected,
  onSelect,
  onAddCustom,
}: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const activeLabel = !selected
    ? "无工作区"
    : (workspaces.find((w) => w.uri === selected)?.name ?? "工作区");

  return (
    <div className="model-selector" ref={ref}>
      <button
        className="model-selector-btn"
        onClick={() => setOpen((v) => !v)}
        title="选择工作区"
      >
        <span className="model-selector-label">
          <IconFolder size={12} /> {activeLabel}
        </span>
        <span className="model-selector-caret">▾</span>
      </button>
      {open && (
        <div
          className="model-selector-dropdown"
          style={{ bottom: "auto", top: "100%", marginTop: 4, marginBottom: 0 }}
        >
          <button
            className={`model-option ${!selected ? "active" : ""}`}
            onClick={() => {
              onSelect("");
              setOpen(false);
            }}
          >
            <span className="model-option-label">无工作区</span>
          </button>
          {workspaces.map((ws) => {
            const isActive = ws.uri === selected;
            return (
              <button
                key={ws.uri}
                className={`model-option ${isActive ? "active" : ""}`}
                onClick={() => {
                  onSelect(ws.uri);
                  setOpen(false);
                }}
              >
                <span className="model-option-label">{ws.name}</span>
              </button>
            );
          })}
          {onAddCustom && (
            <button
              className="model-option"
              onClick={() => {
                setOpen(false);
                const input = window.prompt(
                  "请输入电脑文件夹路径（目录不存在将自动创建）：\n例如：D:\\projects\\my-app",
                );
                if (!input?.trim()) return;
                onAddCustom(input);
              }}
            >
              <span className="model-option-label">+ 新建 / 自定义工作区…</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
