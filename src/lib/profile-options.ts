export const GENDER_OPTIONS = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
] as const;

export function genderSelection(value: string | null | undefined) {
  return GENDER_OPTIONS.some((option) => option.value === value) ? (value ?? "") : "";
}
