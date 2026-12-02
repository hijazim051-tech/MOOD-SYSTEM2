import { useEffect, useRef, useState, type FormEvent } from "react";
import { useBranch } from "../context/BranchContext";
import { assistantDraftPage, localAssistantNavigation, parseAssistantPlan, parseLocalCatalog, parseLocalPurchase, purchaseExample, describeAssistantDraft, readAssistantMemory, saveAssistantMemory, type AssistantMemory, type AssistantDraft } from "../lib/moodAssistant";
import { supabase } from "../lib/supabase";

type Props = {
  userId: string | null;
  pages: { key: string; label: string }[];
  onNavigate: (page: string) => void;
  onDraft: (draft: AssistantDraft, branchId: string) => void;
};

export default function MoodAssistant({ userId, pages, onNavigate, onDraft }: Props) {
  const { selectedBranch, effectiveBranchId } = useBranch();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const memoryKey = userId ? `mood-assistant-memory-v1:${userId}:${effectiveBranchId || "all"}` : "";
  const [memory, setMemory] = useState<AssistantMemory>([]);
  const [showMemory, setShowMemory] = useState(false);
  useEffect(() => {
    setMemory(memoryKey ? readAssistantMemory(memoryKey) : []);
    setShowMemory(false);
    setFeedback("");
    setPrompt("");
  }, [memoryKey]);

  function remember(input: string, reply: string) {
    if (!memoryKey) return;
    const rows = [...readAssistantMemory(memoryKey), { request: input.slice(0, 500), reply: reply.slice(0, 300) }].slice(-4);
    saveAssistantMemory(memoryKey, rows);
    setMemory(rows);
  }

  const request = useRef<AbortController | null>(null);
  const branchRef = useRef(effectiveBranchId);
  branchRef.current = effectiveBranchId;

  useEffect(() => () => request.current?.abort(), []);

  function close() {
    request.current?.abort();
    request.current = null;
    setOpen(false);
    setBusy(false);
    setChecking(false);
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const checkOnly = !event;
    if (request.current || (!checkOnly && !prompt.trim())) return;
    if (!checkOnly) {
      try {
        const localDraft = parseLocalPurchase(prompt) ?? parseLocalCatalog(prompt);
        if (localDraft) {
          const target = assistantDraftPage(localDraft);
          if (!pages.some((page) => page.key === target)) throw new Error("الصفحة المطلوبة غير متاحة لحسابك.");
          if (!effectiveBranchId) throw new Error("اختار مود أو ألفا من فوق قبل تجهيز الأمر.");
          remember(prompt.trim(), describeAssistantDraft(localDraft));
          onDraft(localDraft, effectiveBranchId);
          setPrompt("");
          close();
          return;
        }
      } catch (error) {
        setFeedback(error instanceof Error ? error.message : "راجع سطور المشتريات.");
        return;
      }
      const localPage = localAssistantNavigation(prompt, pages);
      if (localPage) {
        onNavigate(localPage);
        setPrompt("");
        close();
        return;
      }
    }
    const controller = new AbortController();
    request.current = controller;
    const branch = selectedBranch;
    setBusy(true);
    setChecking(checkOnly);
    setFeedback("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("سجّل خروج وادخل مرة ثانية قبل تجربة المساعد.");
      const { data, error } = await supabase.functions.invoke("mood-assistant", {
        body: { prompt: prompt.trim(), pages, branch: branch?.name ?? null, check: checkOnly, history: !checkOnly && memoryKey ? readAssistantMemory(memoryKey) : [] },
        headers: { Authorization: `Bearer ${session.access_token}` },
        signal: controller.signal,
      });
      if (controller.signal.aborted || branchRef.current !== (branch?.id ?? null)) return;
      if (error) {
        const response = error.context instanceof Response ? error.context : null;
        const details = response ? await response.json().catch(() => null) : null;
        const status = response?.status;
        if (details?.code && typeof details.message === "string") throw new Error(details.message);
        if (status === 401) throw new Error("Supabase رفض الدخول (401). راجع إعداد التحقق في دالة mood-assistant.");
        if (status === 404) throw new Error("دالة mood-assistant مش منشورة في مشروع Supabase المتصل (404).");
        if (status === 403) throw new Error("الحساب أو الدالة رفضت الطلب (403).");
        throw new Error(status
          ? `خدمة المساعد أعطت خطأ (${status}). راجع سجل دالة mood-assistant.`
          : "المتصفح ما قدرش يوصل لـSupabase. تأكد إن الدالة منشورة وتسمح باتصال الواجهة.");
      }
      const plan = parseAssistantPlan(data);
      if (plan.kind === "message") {
        if (!checkOnly) remember(prompt.trim(), plan.message);
        setFeedback(plan.message);
        return;
      }
      const target = plan.kind === "navigate" ? plan.page : assistantDraftPage(plan.draft);
      if (!pages.some((page) => page.key === target)) throw new Error("الصفحة غير متاحة لحسابك.");
      if (plan.kind === "draft") {
        if (!branch || branch.id !== branchRef.current || plan.branch !== branch.name) {
          throw new Error("اختار الفرع المطلوب من فوق وابعث الأمر مرة ثانية.");
        }
        remember(prompt.trim(), describeAssistantDraft(plan.draft));
        onDraft(plan.draft, branch.id);
      } else {
        onNavigate(target);
      }
      setPrompt("");
      close();
    } catch (error) {
      if (!controller.signal.aborted) setFeedback(error instanceof Error ? error.message : "تعذر تنفيذ الطلب.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
        setChecking(false);
      }
    }
  }

  return (
    <div dir="rtl" className="fixed bottom-4 left-4 z-40">
      {open ? (
        <form onSubmit={submit} aria-label="مساعد مود" className="max-h-[80dvh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border bg-white p-4 text-gray-900 shadow-xl">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-bold">مساعد مود</h2>
            <button type="button" aria-label="إغلاق المساعد" onClick={close}>✕</button>
          </div>
          <p className="mb-2 text-sm text-gray-600">{selectedBranch?.name || "جميع الفروع"}</p>
          {memory.length > 0 && (
            <div className="mb-2 rounded-lg border p-2 text-sm">
              <div className="flex justify-between gap-2">
                <button type="button" aria-expanded={showMemory} onClick={() => setShowMemory(!showMemory)}>الذاكرة ({memory.length})</button>
                <button type="button" disabled={busy} onClick={() => { saveAssistantMemory(memoryKey, []); setMemory([]); setShowMemory(false); }}>امسح الذاكرة</button>
              </div>
              {showMemory && <ul className="mt-2 max-h-36 space-y-2 overflow-y-auto">
                {memory.map((entry, index) => <li key={index}><strong>{entry.request}</strong><p>{entry.reply}</p></li>)}
              </ul>}
            </div>
          )}
          <label htmlFor="mood-assistant-prompt" className="sr-only">شن تبي تدير؟</label>
          <textarea id="mood-assistant-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)}
            placeholder="مثلاً: ضيف كيني في قسم الورد الطبيعي" maxLength={1200} rows={3}
            className="w-full rounded-xl border p-3" />
          {pages.some((page) => page.key === "purchases") && (
            <button type="button" disabled={busy} onClick={() => { setPrompt(purchaseExample); setFeedback(""); }} className="mt-2 rounded-lg border px-3 py-1.5 text-sm font-bold">
              مثال مشتريات مجاني
            </button>
          )}
          {feedback && <p role="status" className="my-2 text-sm text-gray-700">{feedback}</p>}
          <button disabled={busy || !prompt.trim()} className="mt-2 w-full rounded-xl bg-emerald-700 px-4 py-2 text-white disabled:opacity-50">
            {busy && !checking ? "جاري تجهيز الطلب…" : "إرسال"}
          </button>
          <button type="button" disabled={busy} onClick={() => void submit()} className="mt-2 w-full rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-50">
            {checking ? "جاري اختبار الاتصال…" : "اختبر اتصال AI"}
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => { setFeedback(""); setOpen(true); }} className="rounded-full bg-emerald-800 px-5 py-3 font-bold text-white shadow-lg">
          مساعد مود
        </button>
      )}
    </div>
  );
}
