import type { ProviderOptionSelection } from "@t3tools/contracts";

type Options = ReadonlyArray<ProviderOptionSelection> | null | undefined;

export const selectedOptionValue = (options: Options, id: string) =>
  options?.find((option) => option.id === id)?.value;

export function selectedOptionText(options: Options, id: string): string | undefined {
  const value = selectedOptionValue(options, id);
  return typeof value === "string" ? value : undefined;
}
