
function getProductType(section: SectionKey) {
  const values: Record<SectionKey, string> = {
    natural: "natural_flower",
    boxes: "box",
    artificial: "artificial_flower",
    wrapping: "wrapping",
    additions: "addition",
  };

  return values[section];
}

function getDetailLabel(section: SectionKey) {
  const values: Record<SectionKey, string> = {
    natural: "لون",
    boxes: "حجم",
    artificial: "صنف",
    wrapping: "لون",
    additions: "نوع / تفصيل",
  };

  return values[section];
}

function getDetailPlural(section: SectionKey) {
  const values: Record<SectionKey, string> = {
    natural: "ألوان",
    boxes: "أحجام",
    artificial: "أصناف",
    wrapping: "ألوان",
    additions: "تفاصيل",
  };

  return values[section];
}

function getDetailPlaceholder(section: SectionKey) {
  const values: Record<SectionKey, string> = {
    natural: "مثال: أحمر",
    boxes: "مثال: وسط",
    artificial: "اسم الصنف",
    wrapping: "مثال: أسود",
    additions: "مثال: قماش وردي",
  };

  return values[section];
}

function StatCard({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow">
      <p className="text-gray-500">{label}</p>
      <p className="mt-2 text-3xl font-bold text-emerald-700">
        {value}
      </p>
    </div>
  );
}

function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        className="w-full max-w-2xl space-y-5 rounded-2xl bg-white p-6 shadow-2xl"
        dir="rtl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold">{title}</h2>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-red-100 px-4 py-2 text-red-700"
          >
            ✕
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-2 block font-semibold">{label}</label>
      {children}
    </div>
  );
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error
  ) {
    return String((error as { message: unknown }).message);
  }

  return "حدث خطأ غير متوقع";
