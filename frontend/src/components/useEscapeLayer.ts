import { useCallback, useEffect, useRef } from "react";
import { escapeStack, type EscapeHandler, type EscapeLayer, type EscapeOptions } from "./escapeStack";

// A panel's place on the Escape stack while `active`. It goes on top when it
// becomes active and whenever `stage` changes (unrolled, expanded). The returned
// `raise` puts it on top too: call it when the reader uses the panel.
export function useEscapeLayer(
  active: boolean,
  onEscape: EscapeHandler,
  { fromInputs = false, base = false, stage }: EscapeOptions & { stage?: unknown } = {},
): () => void {
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;
  const layerRef = useRef<EscapeLayer | null>(null);

  useEffect(() => {
    if (!active) return;
    const layer = escapeStack.add(() => handlerRef.current(), { fromInputs, base });
    layerRef.current = layer;
    return () => {
      layer.remove();
      if (layerRef.current === layer) layerRef.current = null;
    };
  }, [active, fromInputs, base]);

  useEffect(() => {
    layerRef.current?.raise();
  }, [stage]);

  return useCallback(() => layerRef.current?.raise(), []);
}
