import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type Payload = {
  action: "create" | "update" | "password";
  userId?: string;
  fullName?: string;
  username?: string;
  password?: string;
  roleId?: string;
  branchId?: string;
  isActive?: boolean;
  employee?: {
    jobTitle: string;
    monthlySalary: number;
    phone: string;
    address: string;
    hireDate: string | null;
    notes: string;
  };
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authHeader = req.headers.get("Authorization") || "";

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerData, error: callerError } = await callerClient.auth.getUser();
    if (callerError || !callerData.user) throw new Error("غير مصرح");

    const { data: callerProfile, error: profileError } = await admin
      .from("user_profiles")
      .select("role,is_owner,is_active,role_id,roles:role_id(name)")
      .eq("id", callerData.user.id)
      .single();
    if (profileError) throw profileError;

    const roleRelation: any = Array.isArray((callerProfile as any).roles)
      ? (callerProfile as any).roles[0]
      : (callerProfile as any).roles;
    const callerRole = String(roleRelation?.name || (callerProfile as any).role || "").toLowerCase();
    if (!callerProfile.is_active || (!callerProfile.is_owner && !["owner", "admin"].includes(callerRole))) {
      throw new Error("هذه العملية للمالك أو المدير العام فقط");
    }

    const body = (await req.json()) as Payload;
    const username = String(body.username || "").trim().toLowerCase();
    const loginEmail = username ? `${username}@mood.local` : "";

    if (body.action === "create") {
      if (!body.fullName?.trim() || !username || !body.password || !body.roleId || !body.branchId) {
        throw new Error("بيانات المستخدم ناقصة");
      }
      if (body.password.length < 6) throw new Error("كلمة المرور لازم تكون 6 أحرف أو أكثر");

      const { data: roleRow, error: roleError } = await admin.from("roles").select("name").eq("id", body.roleId).single();
      if (roleError) throw roleError;

      const employee = body.employee;
      if (employee) {
        if (typeof employee.jobTitle !== "string" || !employee.jobTitle.trim() || employee.jobTitle.length > 120 ||
            !Number.isFinite(employee.monthlySalary) || employee.monthlySalary < 0 || employee.monthlySalary > 99999999.99 ||
            Math.abs(employee.monthlySalary * 100 - Math.round(employee.monthlySalary * 100)) > 0.00001 ||
            typeof employee.phone !== "string" || employee.phone.length > 40 ||
            typeof employee.address !== "string" || employee.address.length > 250 ||
            typeof employee.notes !== "string" || employee.notes.length > 1000 ||
            (employee.hireDate !== null && (typeof employee.hireDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(employee.hireDate)))) {
          throw new Error("بيانات الوظيفة أو الراتب غير صحيحة");
        }
        const { error: branchError } = await admin.from("branches").select("id").eq("id", body.branchId).eq("is_active", true).single();
        if (branchError) throw new Error("اختر محلًا نشطًا");
      }

      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: loginEmail,
        password: body.password,
        email_confirm: true,
        user_metadata: { username, full_name: body.fullName.trim() },
      });
      if (createError || !created.user) throw createError || new Error("تعذر إنشاء الحساب");

      const profile = {
        id: created.user.id,
        full_name: body.fullName.trim(),
        username,
        email: loginEmail,
        role: String(roleRow.name || "employee").toLowerCase(),
        role_id: body.roleId,
        branch_id: body.branchId,
        is_active: body.isActive !== false,
        is_owner: String(roleRow.name || "").toLowerCase() === "owner",
      };

      const { error: insertError } = employee
        ? await admin.rpc("save_new_employee_profile", {
          p_profile: profile,
          p_details: {
            user_id: created.user.id,
            job_title: employee.jobTitle.trim(),
            monthly_salary: employee.monthlySalary,
            phone: employee.phone.trim(),
            address: employee.address.trim(),
            hire_date: employee.hireDate,
            notes: employee.notes.trim(),
          },
        })
        : await admin.from("user_profiles").upsert(profile);
      if (insertError) {
        const { error: cleanupError } = await admin.auth.admin.deleteUser(created.user.id);
        if (cleanupError) {
          console.error("Employee auth rollback failed", created.user.id, cleanupError);
          throw new Error("تعذر إكمال الحفظ وحذف حساب الدخول المؤقت. راجع الحساب قبل إعادة المحاولة.");
        }
        throw new Error(insertError.message);
      }
      return json({ success: true, userId: created.user.id });
    }

    if (!body.userId) throw new Error("معرف المستخدم مطلوب");

    if (body.action === "password") {
      if (!body.password || body.password.length < 6) throw new Error("كلمة المرور لازم تكون 6 أحرف أو أكثر");
      const { error } = await admin.auth.admin.updateUserById(body.userId, { password: body.password });
      if (error) throw error;
      return json({ success: true });
    }

    if (body.action === "update") {
      if (!body.fullName?.trim() || !username || !body.roleId || !body.branchId) throw new Error("بيانات المستخدم ناقصة");
      const { data: roleRow, error: roleError } = await admin.from("roles").select("name").eq("id", body.roleId).single();
      if (roleError) throw roleError;

      const { error: authUpdateError } = await admin.auth.admin.updateUserById(body.userId, {
        email: loginEmail,
        email_confirm: true,
        user_metadata: { username, full_name: body.fullName.trim() },
      });
      if (authUpdateError) throw authUpdateError;

      const nextRoleName = String(roleRow.name || "employee").toLowerCase();
      const nextIsOwner = nextRoleName === "owner";

      const { data: targetProfile, error: targetProfileError } = await admin
        .from("user_profiles")
        .select("is_owner")
        .eq("id", body.userId)
        .single();
      if (targetProfileError) throw targetProfileError;

      // لا نسمح بإزالة صفة المالك من آخر حساب مالك في المنظومة بالخطأ.
      if ((targetProfile as any)?.is_owner && !nextIsOwner) {
        const { count, error: ownersCountError } = await admin
          .from("user_profiles")
          .select("id", { count: "exact", head: true })
          .eq("is_owner", true);
        if (ownersCountError) throw ownersCountError;
        if ((count || 0) <= 1) {
          throw new Error("لا يمكن تغيير دور آخر حساب مالك في المنظومة");
        }
      }

      const { error: updateError } = await admin.from("user_profiles").update({
        full_name: body.fullName.trim(),
        username,
        email: loginEmail,
        role: nextRoleName,
        role_id: body.roleId,
        branch_id: body.branchId,
        is_active: body.isActive !== false,
        is_owner: nextIsOwner,
      }).eq("id", body.userId);
      if (updateError) throw updateError;
      return json({ success: true });
    }

    throw new Error("عملية غير معروفة");
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : "حدث خطأ" }, 400);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
