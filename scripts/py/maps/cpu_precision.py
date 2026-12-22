"""Full-precision maths for a bfloat16 model on a CPU that cannot multiply bfloat16 natively (#3516).

AVX2 emulates bfloat16 products about 6x slower than float32, but float32 weights would double the model's memory.
The weights stay bfloat16; only the multi-token products run in float32.
"""
import torch
import torch.nn.functional as F
from torch.overrides import TorchFunctionMode

# Below this many tokens, converting the weights costs more than the faster product saves.
MIN_TOKENS = 8


class FloatProducts(TorchFunctionMode):
    def __torch_function__(self, func, types, args=(), kwargs=None):
        kwargs = kwargs or {}
        if (func not in (F.linear, F.scaled_dot_product_attention) or args[0].dtype != torch.bfloat16
                or args[0].device.type != "cpu" or args[0].shape[-2] < MIN_TOKENS):
            return func(*args, **kwargs)

        def widen(value):
            return value.float() if isinstance(value, torch.Tensor) and value.dtype == torch.bfloat16 else value

        return func(*map(widen, args), **{key: widen(value) for key, value in kwargs.items()}).to(torch.bfloat16)
