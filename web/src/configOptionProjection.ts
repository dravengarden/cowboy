import type { ConfigOption } from "./protocol";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isChoice(value: unknown): value is ConfigOption["options"][number] {
  return isRecord(value) &&
    (typeof value.value === "string" || typeof value.value === "boolean") &&
    typeof value.name === "string";
}

/** ACP boolean options have a currentValue but no options array. Project
 * them onto the shared choice controls without changing the wire value type.
 * Unsupported/malformed choices must never crash the application shell. */
export function projectConfigOptions(value: unknown): ConfigOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((option: unknown) => {
    if (!isRecord(option) || typeof option.id !== "string" ||
      typeof option.name !== "string" ||
      (typeof option.currentValue !== "string" && typeof option.currentValue !== "boolean")) {
      return [];
    }
    const options = Array.isArray(option.options)
      ? option.options.flatMap((choice: unknown) =>
        isChoice(choice) ? [choice] :
          isRecord(choice) && typeof choice.group === "string" && Array.isArray(choice.options)
            ? choice.options.filter(isChoice) : []
      )
      : option.type === "boolean" && typeof option.currentValue === "boolean"
        ? [{ value: true, name: "On" }, { value: false, name: "Off" }]
        : [];
    return [{ ...option, options } as ConfigOption];
  });
}
