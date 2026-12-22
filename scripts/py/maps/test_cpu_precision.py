"""Run with the host model venv: scripts/py/audio/.venv/bin/python -I scripts/py/maps/test_cpu_precision.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import torch
except ImportError:
    torch = None
else:
    import torch.nn.functional as F
    from torch.overrides import TorchFunctionMode
    from cpu_precision import MIN_TOKENS, FloatProducts

    class Recorder(TorchFunctionMode):
        """Entered outside FloatProducts, so it sees the precision each product really runs in."""

        def __init__(self):
            super().__init__()
            self.products = []

        def __torch_function__(self, func, types, args=(), kwargs=None):
            if func is F.linear:
                self.products.append(args[0].dtype)
            return func(*args, **(kwargs or {}))


@unittest.skipIf(torch is None, "torch is only in the host model venv")
class FloatProductsTest(unittest.TestCase):
    def run_layer(self, tokens):
        torch.manual_seed(0)
        layer = torch.nn.Linear(64, 64).to(torch.bfloat16)
        x = torch.randn(1, tokens, 64, dtype=torch.bfloat16)
        with Recorder() as recorder, FloatProducts():
            out = layer(x)
        # The model keeps its half-size weights and activations: float32 ones do not fit the shared heavy slice.
        self.assertEqual((layer.weight.dtype, out.dtype), (torch.bfloat16, torch.bfloat16))
        return recorder.products, layer, x, out

    def test_reading_an_image_never_uses_emulated_products(self):
        # Emulated products are what made one map cost an hour of CPU. This also fails if a torch upgrade
        # stops routing nn.Linear through function modes, which would silently bring that back.
        products, layer, x, out = self.run_layer(MIN_TOKENS)
        self.assertEqual(products, [torch.float32])
        exact = F.linear(x.float(), layer.weight.float(), layer.bias.float()).to(torch.bfloat16)
        self.assertTrue(torch.equal(out, exact))

    def test_writing_one_token_skips_the_weight_conversion(self):
        for tokens in (1, MIN_TOKENS - 1):
            products, *_ = self.run_layer(tokens)
            self.assertEqual(products, [torch.bfloat16])

    def test_gpu_products_stay_bfloat16(self):
        # The PC's GPU multiplies bfloat16 natively. "meta" stands in for it: any device other than the CPU.
        x = torch.empty(1, MIN_TOKENS, 64, dtype=torch.bfloat16, device="meta")
        with Recorder() as recorder, FloatProducts():
            F.linear(x, torch.empty(64, 64, dtype=torch.bfloat16, device="meta"))
        self.assertEqual(recorder.products, [torch.bfloat16])


if __name__ == "__main__":
    unittest.main()
