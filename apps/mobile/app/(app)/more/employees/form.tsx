import {
  STAFF_ACCOUNT_ROLES,
  compensationTypeLabel,
  employeeWorkProfileLabel,
  formatRoleName,
  normalizeDecimalInput,
  type Employee,
  type EmployeeCompensationType,
  type EmployeePayload,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { useEmployeesQuery, useSaveEmployee, useStagesQuery, useWorkShiftsQuery } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { Button, CheckRow, SelectField, TextField } from "@/shared/ui/controls";
import { Banner, MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { useUiStore } from "@/stores/ui-store";

/**
 * Mechanic Master is an unresolved product role (AGENTS.md): it is not offered
 * for new employees; an existing one keeps its profile when edited.
 */
const CREATABLE_PROFILES = ["STAGE_WORKER", "MACHINE_OPERATOR", "MECHANIC", "STAFF"] as const;
const ACCOUNT_PROFILES = new Set(["MECHANIC", "MECHANIC_MASTER", "STAFF"]);

export default function EmployeeFormRoute() {
  return (
    <AreaGuard area="employees" backTo={routes.employees} endpoint="employeesCreate" title="Xodim">
      <EmployeeFormLoader />
    </AreaGuard>
  );
}

function EmployeeFormLoader() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const employeesQuery = useEmployeesQuery(Boolean(id));
  if (!id) return <EmployeeForm />;
  const employee = (employeesQuery.data ?? []).find((item) => item.id === id);
  if (employee) return <EmployeeForm employee={employee} />;
  return (
    <Screen backTo={routes.employees} title="Xodimni tahrirlash">
      <QueryState queries={[employeesQuery]}>
        <EmptyState description="Xodim topilmadi." title="Topilmadi" />
      </QueryState>
    </Screen>
  );
}

/** API rule: Staff and Mechanic Master are salaried; every other profile is piece-rate. */
function compensationFor(profile: string): EmployeeCompensationType {
  return profile === "STAFF" || profile === "MECHANIC_MASTER" ? "SALARIED" : "PIECE_RATE";
}

function defaultRole(profile: string): string {
  if (profile === "MECHANIC") return "Mechanic";
  if (profile === "MECHANIC_MASTER") return "Mechanic Master";
  return "";
}

function EmployeeForm({ employee }: { employee?: Employee }) {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const stagesQuery = useStagesQuery();
  const shiftsQuery = useWorkShiftsQuery();
  const mutation = useSaveEmployee();
  const [name, setName] = useState(employee?.name ?? "");
  const [workProfile, setWorkProfile] = useState<string>(employee?.workProfile ?? "STAGE_WORKER");
  const [compensationType, setCompensationType] = useState<EmployeeCompensationType>(
    employee?.compensationType ?? compensationFor("STAGE_WORKER"),
  );
  const [workShiftId, setWorkShiftId] = useState(employee?.workShift?.id ?? "");
  const [stageIds, setStageIds] = useState<string[]>(employee?.stages.map((stage) => stage.id) ?? []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [roleName, setRoleName] = useState(employee?.account?.roleNames[0] ?? "");
  const [salary, setSalary] = useState(employee?.salaryAgreement?.monthlyAmount ?? "");
  const [showErrors, setShowErrors] = useState(false);

  const needsAccount = ACCOUNT_PROFILES.has(workProfile) && !employee?.account;
  const profiles = employee?.workProfile === "MECHANIC_MASTER" ? [...CREATABLE_PROFILES, "MECHANIC_MASTER"] : CREATABLE_PROFILES;
  const roleOptions = workProfile === "STAFF" ? STAFF_ACCOUNT_ROLES : defaultRole(workProfile) ? [defaultRole(workProfile)] : [];
  const stages = (stagesQuery.data ?? []).filter((stage) => stage.name !== "Ombor");
  const normalizedSalary = normalizeDecimalInput(salary);
  const salaryChanged = !employee || normalizedSalary !== employee.salaryAgreement?.monthlyAmount;

  const errors = {
    name: !name.trim() ? "Ism kiritilishi shart." : null,
    stages: workProfile === "STAGE_WORKER" && stageIds.length === 0 ? "Kamida bitta bosqich tanlang." : null,
    email: needsAccount && !/^\S+@\S+\.\S+$/.test(email.trim()) ? "Email to'g'ri kiritilishi shart." : null,
    password: needsAccount && password.length < 8 ? "Parol kamida 8 belgidan iborat bo'lishi kerak." : null,
    role: needsAccount && !roleName ? "Dastur roli tanlanishi shart." : null,
    salary:
      compensationType === "SALARIED" && (!employee || salary.trim()) && !normalizedSalary
        ? "Oylik summa 0 yoki undan katta son bo'lishi kerak."
        : null,
  };

  function changeProfile(next: string) {
    setWorkProfile(next);
    setCompensationType(compensationFor(next));
    if (next !== "STAGE_WORKER") setStageIds([]);
    if (!employee?.account) setRoleName(defaultRole(next));
    if (!ACCOUNT_PROFILES.has(next)) {
      setEmail("");
      setPassword("");
    }
  }

  async function submit() {
    setShowErrors(true);
    mutation.reset();
    if (Object.values(errors).some(Boolean)) return;
    const payload: EmployeePayload = {
      name: name.trim(),
      workProfile,
      compensationType,
      stageIds: workProfile === "STAGE_WORKER" ? stageIds : [],
      workShiftId: workShiftId || undefined,
      account: needsAccount ? { email: email.trim(), password, roleName } : undefined,
      // The API contract takes a number; it stores it as a decimal salary agreement.
      monthlySalaryAmount:
        compensationType === "SALARIED" && salaryChanged && normalizedSalary ? Number(normalizedSalary) : undefined,
    };
    try {
      const result = await mutation.submit({ employeeId: employee?.id, payload });
      if (!result) return;
      setPassword("");
      showFlash(employee ? "Xodim ma'lumotlari yangilandi." : "Yangi xodim yaratildi.");
      router.back();
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.employees}
      eyebrow="Xodimlar"
      footer={<Button label={employee ? "O'zgarishni saqlash" : "Xodim yaratish"} loading={mutation.isPending} onPress={() => void submit()} />}
      subtitle="Ism, lavozim, smena va kerak bo'lsa ish bosqichlarini belgilang."
      title={employee ? "Xodimni tahrirlash" : "Xodim qo'shish"}
    >
      <QueryState queries={[stagesQuery, shiftsQuery]}>
        <TextField error={showErrors ? errors.name : null} label="Ism" onChangeText={setName} required value={name} />
        <SelectField
          label="Lavozim"
          onChange={changeProfile}
          options={profiles.map((profile) => ({ value: profile, label: employeeWorkProfileLabel[profile] ?? profile }))}
          required
          value={workProfile}
        />
        {/* Fixed by the work profile (API rule; Web shows it disabled too). */}
        <Card>
          <KeyValueList items={[{ label: "Hisoblash turi", value: compensationTypeLabel[compensationType] }]} />
        </Card>
        <SelectField
          clearLabel="Smenasiz"
          label="Ish smenasi"
          onChange={setWorkShiftId}
          options={(shiftsQuery.data ?? []).map((shift) => ({ value: shift.id, label: shift.name }))}
          placeholder="Smena tanlang"
          value={workShiftId}
        />

        {workProfile === "STAGE_WORKER" ? (
          <Section title="Ish bosqichlari">
            {stages.map((stage) => (
              <CheckRow
                checked={stageIds.includes(stage.id)}
                key={stage.id}
                label={stage.name}
                onToggle={() =>
                  setStageIds((current) =>
                    current.includes(stage.id) ? current.filter((value) => value !== stage.id) : [...current, stage.id],
                  )
                }
              />
            ))}
            {showErrors && errors.stages ? <Banner message={errors.stages} tone="error" /> : null}
          </Section>
        ) : null}

        {needsAccount ? (
          <Section description="Mexanik va ofis xodimlari dasturga o'z hisobi bilan kiradi." title="Dastur hisobi">
            <Card>
              <TextField autoCapitalize="none" error={showErrors ? errors.email : null} keyboardType="email-address" label="Email" onChangeText={setEmail} required value={email} />
              <TextField error={showErrors ? errors.password : null} label="Vaqtinchalik parol" onChangeText={setPassword} required secureTextEntry value={password} />
              <SelectField
                error={showErrors ? errors.role : null}
                label="Dastur roli"
                onChange={setRoleName}
                options={roleOptions.map((role) => ({ value: role, label: formatRoleName(role) }))}
                required
                value={roleName}
              />
            </Card>
          </Section>
        ) : null}

        {compensationType === "SALARIED" ? (
          <TextField
            error={showErrors ? errors.salary : null}
            keyboardType="decimal-pad"
            label="Oylik summa"
            onChangeText={setSalary}
            required={!employee}
            value={salary}
          />
        ) : null}

        {mutation.error ? <MutationError error={mutation.error} /> : null}
      </QueryState>
    </Screen>
  );
}
