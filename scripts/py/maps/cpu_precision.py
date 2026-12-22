"""Full-precision maths for a bfloat16 model on a CPU that cannot multiply bfloat16 natively (#3516).

AVX2 emulates bfloat16 products: reading a 1,200-token map takes 6.6x the CPU time of float32. Float32 weights
would double the model's memory, so the weights stay bfloat16 and only the multi-token linear layers run in float32.
"""
import torch
import torch.nn.functional as F
from torch.overrides import TorchFunctionMode

# Below this, converting the weights costs more than the faster product saves (measured on the NUC).
MIN_TOKENS = 16


class FloatProducts(TorchFunctionMode):
    def __torch_function__(self, func, types, args=(), kwargs=None):
        kwargs = kwargs or {}
        if (func is not F.linear or args[0].dtype != torch.bfloat16 or args[0].device.type != "cpu"
                or args[0].shape[-2] < MIN_TOKENS):
            return func(*args, **kwargs)
        x, weight, *bias = (value if value is None else value.float() for value in args)
        return func(x, weight, *bias, **kwargs).to(torch.bfloat16)
