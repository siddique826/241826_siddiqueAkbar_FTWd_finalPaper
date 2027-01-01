import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsString,
  Length,
  Matches,
  Min,
  IsOptional,
  IsInt,
  IsIn,
} from "class-validator";
import { Position, collection, analyse, remaining } from "./evidence";

export class Login {
  @IsIn(["curator", "examiner", "historian"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}

export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "authorise", "record", "revise", "submit", "publish"])
  action!: string;
  @IsOptional() @IsString() test?: string;
  @IsOptional() @IsIn(["yes", "no", "blank"]) answer?: string;
  @IsOptional() @IsString() reason?: string;
}

export class CheckDto {
  @IsString() @Length(1, 200) key!: string;
}

export type State = Position & {
  phase: string;
  version: number;
  pending: string;
};

export function opening(): State {
  return {
    phase: "Sealed",
    version: 0,
    pending: "",
    budget: collection.budget,
    readings: [],
  };
}

function validateActionFields(c: Command) {
  switch (c.action) {
    case "open":
    case "submit":
    case "publish":
      if (
        c.test !== undefined ||
        c.answer !== undefined ||
        c.reason !== undefined
      )
        throw new BadRequestException(
          `Action '${c.action}' does not accept test, answer, or reason`,
        );
      break;
    case "authorise":
      if (!c.test || c.answer !== undefined || c.reason !== undefined)
        throw new BadRequestException(
          "Action 'authorise' requires only 'test'",
        );
      break;
    case "record":
      if (!c.test || !c.answer || c.reason !== undefined)
        throw new BadRequestException(
          "Action 'record' requires only 'test' and 'answer'",
        );
      break;
    case "revise":
      if (!c.test || !c.answer || !c.reason?.trim())
        throw new BadRequestException(
          "Action 'revise' requires 'test', 'answer', and nonempty 'reason'",
        );
      break;
  }
}

export function sameCommand(a: Command, b: Command) {
  return (
    a.key === b.key &&
    a.version === b.version &&
    a.action === b.action &&
    (a.test ?? undefined) === (b.test ?? undefined) &&
    (a.answer ?? undefined) === (b.answer ?? undefined) &&
    (a.reason?.trim() ?? undefined) === (b.reason?.trim() ?? undefined)
  );
}

export function decide(before: State, c: Command, actor: string) {
  validateActionFields(c);
  const role =
    c.action === "record" || c.action === "revise"
      ? "examiner"
      : c.action === "publish"
        ? "historian"
        : "curator";
  if (actor !== role) throw new ForbiddenException();
  if (c.version !== before.version)
    throw new ConflictException("Version conflict");
  const s = structuredClone(before);
  if (s.phase === "Sealed" && c.action === "open") {
    s.phase = "Study";
  } else if (s.phase === "Study" && c.action === "authorise") {
    if (analyse(s.readings).verdict === "Conflict")
      throw new ConflictException(
        "New authorisations suspended during Conflict",
      );
    const t = remaining(s).find((x) => x.id === c.test);
    if (!t) throw new BadRequestException("Inspection unavailable");
    s.pending = t.id;
    s.budget -= t.cost;
    s.phase = "Pending";
  } else if (s.phase === "Pending" && c.action === "record") {
    if (!c.answer || c.test !== s.pending)
      throw new BadRequestException("Check pending inspection");
    s.readings.push({ test: s.pending, answer: c.answer, revision: 1 });
    s.pending = "";
    s.phase = "Study";
  } else if (s.phase === "Study" && c.action === "revise") {
    const r = s.readings.find((x) => x.test === c.test);
    if (!r) throw new BadRequestException("Reading not found");
    if (r.answer === "blank")
      throw new BadRequestException(
        "A blank reading cannot be turned into evidence by transcription",
      );
    if (c.answer === "blank")
      throw new BadRequestException("Cannot revise a yes/no reading to blank");
    if (c.answer === r.answer)
      throw new BadRequestException(
        "Revision must change to the opposite answer",
      );
    if (!c.reason?.trim())
      throw new BadRequestException("Nonempty reason required");
    r.answer = c.answer!;
    r.revision++;
  } else if (c.action === "submit" && s.phase === "Study") {
    s.phase = "Review";
  } else if (c.action === "publish" && s.phase === "Review") {
    s.phase = "Published";
  } else {
    throw new ConflictException("Action unavailable");
  }
  s.version++;
  return s;
}

export function view(s: State) {
  return {
    ...s,
    available: remaining(s).map((t) => t.id),
    finding: analyse(s.readings),
  };
}
