import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert";
import { compactModelDisplayLabel, compactModelToken } from "./modelPresentation";

test("compact model names preserve distinguishing variants and versions", () => {
  const cases = [
    ["Gemini 4 Neon", "Neon"],
    ["gemini-4-neon", "Neon"],
    ["Gemini 4 Hydrogen", "Hydrogen"],
    ["gemini-4-hydrogen", "Hydrogen"],
    ["Gemini 3.1 Pro", "3.1 Pro"],
    ["gemini-3.1-pro", "3.1 Pro"],
    ["Claude Opus 4.6", "Opus 4.6"],
    ["claude-opus-4-6", "Opus 4.6"],
    ["claude-opus-5-5", "Opus 5.5"],
    ["Claude Sonnet 4.5", "Sonnet 4.5"],
    ["claude-sonnet-5-5", "Sonnet 5.5"],
    ["GPT-6.2-Sol", "Sol"],
    ["gpt-6.2-sol", "Sol"],
    ["GPT-6.2-Astra", "Astra"],
    ["gpt-6.2-astra", "Astra"],
    ["GPT-6-Luna", "Luna"],
    ["gpt-6-luna", "Luna"],
    ["GPT-5.4", "GPT-5.4"],
    ["Grok 4", "Grok 4"],
    ["grok-4", "Grok 4"],
    ["DeepSeek Reasoner", "Reasoner"],
    ["deepseek-reasoner", "Reasoner"],
    ["DeepSeek Chat", "Chat"],
    ["deepseek-chat", "Chat"],
    ["anthropic/claude-opus-4-6[1M]-20251201-preview", "Opus 4.6"],
    ["google/vertex/gemini-4-neon-exp-200k/high", "Neon"],
    ["openai/gpt-6.2-sol-max", "Sol"],
    ["Codex", "Codex"],
    ["  ", ""],
    [null, ""],
    [undefined, ""],
  ] as const;
  for (const [input, expected] of cases) assertEquals(compactModelDisplayLabel(input), expected);
});

test("sidebar model tokens retain their ultra-compact contract", () => {
  for (const [input, expected] of [
    ["gemini-4-neon-high", "neon"],
    ["claude-opus-5-5[1M]", "opus"],
    ["openai/gpt-6.2-sol/xhigh", "sol"],
    ["grok-4", "grok-4"],
    ["GPT-5.4", "gpt-5.4"],
    ["Codex", ""],
    [null, ""],
  ] as const)
    assertEquals(compactModelToken(input), expected);
});
