"""Local Qwen map tags. Accept only complete responses, retry smaller requests on failure."""
import json
import os
import re
from contextlib import nullcontext

from vtt_tag_fields import MULTI, SINGLE, VOCAB, coerce

MODEL = "Qwen/Qwen3-VL-2B-Instruct"
COUNTS = ("levels", "rooms_est")
FIELDS = (*VOCAB, *COUNTS, "description")
GROUPS = (("map_type", "settings", "environments", "interior", "features", "structures",
           "scale", "flow", "levels", "rooms_est"),
          ("time_of_day", "weather", "season", "light_sources", "moods", "materials",
           "style", "genre_fit", "description"))


class QwenTagError(ValueError):
    """A model response cannot be accepted as a complete set of map tags."""


def repeated_suffix(tokens):
    """Detect three adjacent copies of a token block, including long list loops."""
    for width in range(1, min(64, len(tokens) // 3) + 1):
        copies = max(3, (12 + width - 1) // width)
        if len(tokens) >= width * copies and tokens[-width * copies:] == tokens[-width:] * copies:
            return True
    return False


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise QwenTagError(f"duplicate key: {key}")
        result[key] = value
    return result


def is_count(value, field):
    return type(value) is int and value >= (1 if field == "levels" else 0)


def complete_tags(tags, empty_reasons):
    """Validate a persisted tag record, including explicit reasons for every blank."""
    if not isinstance(tags, dict) or set(tags) != set(FIELDS) or not isinstance(empty_reasons, dict):
        return False
    blank = set()
    for field, value in tags.items():
        if field in MULTI:
            if (not isinstance(value, list) or len(value) > MULTI[field]
                    or any(not isinstance(v, str) or v not in VOCAB[field] for v in value)
                    or len(set(value)) != len(value)):
                return False
            if not value:
                blank.add(field)
        elif field in SINGLE:
            if value is None:
                blank.add(field)
            elif value not in VOCAB[field]:
                return False
        elif field in COUNTS:
            if value is None:
                blank.add(field)
            elif not is_count(value, field):
                return False
        elif not isinstance(value, str) or len(value) > 300:
            return False
        elif not value.strip():
            blank.add(field)
    return set(empty_reasons) == blank and all(isinstance(v, str) and v.strip() for v in empty_reasons.values())


def validate_response(text, fields, output_tokens, limit, repeated=False):
    if output_tokens >= limit:
        raise QwenTagError("output token cap")
    if repeated:
        raise QwenTagError("repeated output")
    fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", text.strip(), re.S)
    try:
        raw = json.loads(fenced.group(1) if fenced else text, object_pairs_hook=unique_object)
    except json.JSONDecodeError as exc:
        raise QwenTagError("incomplete or invalid JSON") from exc
    if not isinstance(raw, dict) or set(raw) != set(fields):
        raise QwenTagError("missing or unexpected fields")

    reasons = {}
    for field, value in raw.items():
        if value is None:
            reasons[field] = "model could not determine from image"
        elif field in MULTI and value == []:
            reasons[field] = "model found no applicable visible values"
        elif field in MULTI:
            if not isinstance(value, (list, str)) or (isinstance(value, list) and
                    any(not isinstance(v, str) for v in value)):
                raise QwenTagError(f"invalid list: {field}")
            values = value if isinstance(value, list) else re.split(r"[,;]", value)
            if any(repeated_suffix(values[:end]) for end in range(1, len(values) + 1)):
                raise QwenTagError(f"repeated list: {field}")
        elif field in SINGLE and not isinstance(value, str):
            raise QwenTagError(f"invalid scalar: {field}")
        elif field in COUNTS:
            if isinstance(value, str) and value.isascii() and value.isdecimal():
                raw[field] = int(value)
            if not is_count(raw[field], field):
                raise QwenTagError(f"invalid count: {field}")
        elif field == "description" and (not isinstance(value, str) or not value.strip()):
            raise QwenTagError("invalid description")

    normalized, dropped = coerce(raw)
    tags = {field: normalized.get(field) for field in fields}
    for field, value in tags.items():
        if value in (None, [], "") and field not in reasons:
            raise QwenTagError(f"no valid value for {field}")
    return tags, reasons, dropped


def prompt_for(fields, title=None):
    instructions = []
    for field in fields:
        if field in VOCAB:
            shape = f"array, maximum {MULTI[field]} distinct values" if field in MULTI else "one value"
            instructions.append(f"{field} ({shape}): {', '.join(VOCAB[field])}")
        elif field == "levels":
            instructions.append("levels: integer count of floors shown (at least 1)")
        elif field == "rooms_est":
            instructions.append("rooms_est: integer count of distinct rooms or areas")
        else:
            instructions.append("description: one sentence, at most 40 words, describing place and layout")
    # The export's own name says what the place is; the picture alone made a police station a dungeon.
    named = f'The map is called "{title}". ' if title else ""
    return ("Tag this top-down battle map for a game-design search index. " + named +
            "Return one compact JSON object with each requested key exactly once, no prose. "
            "Use the closest listed values. Never repeat a value in an array. "
            "Use [] when no listed array values are visible and null if you cannot tell from the image. "
            "Use only these keys and their allowed values:\n" + "\n".join(instructions))


def tag_image(generate, title=None):
    """Try all facets in one inference. If it fails, split the request and retry failed groups."""
    attempts, tags, reasons, dropped = [], {}, {}, []

    def ask(fields):
        limit = min(600, 120 + 30 * len(fields))
        text, tin, tout, repeated = generate(prompt_for(fields, title), limit)
        attempt = {"fields": list(fields), "input": tin, "output": tout, "raw_text": text[:4000]}
        attempts.append(attempt)
        try:
            valid, empty, rejected = validate_response(text, fields, tout, limit, repeated)
        except QwenTagError as exc:
            attempt["error"] = str(exc)
            return False
        tags.update(valid)
        reasons.update(empty)
        dropped.extend(rejected)
        return True

    if not ask(FIELDS):
        for group in GROUPS:
            if not ask(group):
                for field in group:
                    if ask((field,)):
                        continue
                    if field in MULTI:  # one endless list must not cost the look its other tags
                        tags[field], reasons[field] = [], "model did not finish this list"
                    else:
                        return {}, {"status": "failed", "model": MODEL, "attempts": attempts,
                                    "error": f"could not validate {field} after retries"}
    if not complete_tags(tags, reasons):
        raise QwenTagError("inconsistent validated tags")
    return tags, {"status": "complete", "model": MODEL, "attempts": attempts, "empty_reasons": reasons,
                  "dropped": dropped}


class QwenTagger:
    def __init__(self, torch):
        from transformers import AutoTokenizer, Qwen3VLForConditionalGeneration, StoppingCriteria, StoppingCriteriaList
        from transformers.models.qwen2_vl.image_processing_qwen2_vl import Qwen2VLImageProcessor
        from cpu_precision import FloatProducts

        class StopRepeating(StoppingCriteria):
            def __init__(self, input_length):
                self.input_length = input_length
                self.repeated = False

            def __call__(self, input_ids, scores, **kwargs):
                # Only examine new tokens, never the repeated image placeholder in the prompt.
                tokens = input_ids[0, self.input_length:][-192:].tolist()
                self.repeated = repeated_suffix(tokens)
                return self.repeated

        self.stop_repeating = StopRepeating
        self.float_products = FloatProducts
        self.criteria_list = StoppingCriteriaList
        self.torch = torch
        self.device = os.environ.get("OGM_MAP_TAG_DEVICE", "cpu")
        if self.device not in ("cpu", "cuda") or self.device == "cuda" and not torch.cuda.is_available():
            raise ValueError("OGM_MAP_TAG_DEVICE must be cpu or an available cuda device")
        self.model = Qwen3VLForConditionalGeneration.from_pretrained(
            MODEL, local_files_only=True, torch_dtype=torch.bfloat16).eval().to(self.device)
        # Skip the bundled video processor, which requires torchvision.
        self.ip = Qwen2VLImageProcessor.from_pretrained(MODEL, local_files_only=True)
        self.tok = AutoTokenizer.from_pretrained(MODEL, local_files_only=True)

    def tag(self, im, title=None):
        im.thumbnail((1024, 1024))
        px = self.ip(images=[im], return_tensors="pt")
        n_pad = int(px["image_grid_thw"].prod()) // self.ip.merge_size ** 2
        pixels = px["pixel_values"].to(device=self.device, dtype=self.torch.bfloat16)
        grid = px["image_grid_thw"].to(self.device)

        def generate(prompt, limit):
            text = ("<|im_start|>user\n<|vision_start|>" + "<|image_pad|>" * n_pad +
                    "<|vision_end|>" + prompt + "<|im_end|>\n<|im_start|>assistant\n")
            inp = self.tok(text, return_tensors="pt").to(self.device)
            tin = int(inp["input_ids"].shape[1])
            stop = self.stop_repeating(tin)
            with self.torch.no_grad(), self.float_products() if self.device == "cpu" else nullcontext():
                ids = self.model.generate(**inp, pixel_values=pixels, image_grid_thw=grid, max_new_tokens=limit,
                                          do_sample=False, repetition_penalty=1.05,
                                          stopping_criteria=self.criteria_list([stop]))
            output = ids[:, tin:]
            return self.tok.batch_decode(output, skip_special_tokens=True)[0], tin, int(output.shape[1]), stop.repeated

        return tag_image(generate, title)
