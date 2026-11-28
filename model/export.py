# Converts the official Real-ESRGAN "realesr-general-x4v3" weights to ONNX.
# Architecture: SRVGGNetCompact from https://github.com/xinntao/Real-ESRGAN (BSD-3-Clause).
import sys

import torch
import torch.nn as nn
import torch.nn.functional as F


class SRVGGNetCompact(nn.Module):
    def __init__(self, num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4):
        super().__init__()
        self.upscale = upscale
        self.body = nn.ModuleList()
        self.body.append(nn.Conv2d(num_in_ch, num_feat, 3, 1, 1))
        self.body.append(nn.PReLU(num_parameters=num_feat))
        for _ in range(num_conv):
            self.body.append(nn.Conv2d(num_feat, num_feat, 3, 1, 1))
            self.body.append(nn.PReLU(num_parameters=num_feat))
        self.body.append(nn.Conv2d(num_feat, num_out_ch * upscale * upscale, 3, 1, 1))
        self.upsampler = nn.PixelShuffle(upscale)

    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        out = self.upsampler(out)
        base = F.interpolate(x, scale_factor=self.upscale, mode='nearest')
        return out + base


state = torch.load('realesr-general-x4v3.pth', map_location='cpu', weights_only=True)
params = state.get('params_ema') or state.get('params') or state
model = SRVGGNetCompact()
model.load_state_dict(params, strict=True)  # fails loudly if the architecture doesn't match
model.eval()
print('weights loaded, parameters:', sum(p.numel() for p in model.parameters()))

dummy = torch.rand(1, 3, 64, 64)
torch.onnx.export(
    model, dummy, 'realesr-general-x4v3.onnx',
    input_names=['input'], output_names=['output'],
    dynamic_axes={'input': {2: 'h', 3: 'w'}, 'output': {2: 'h4', 3: 'w4'}},
    opset_version=17, dynamo=False,
)

# Check ONNX output matches PyTorch on a random tile.
import numpy as np
import onnxruntime as ort

x = torch.rand(1, 3, 96, 80)
with torch.no_grad():
    ref = model(x).numpy()
sess = ort.InferenceSession('realesr-general-x4v3.onnx', providers=['CPUExecutionProvider'])
got = sess.run(None, {'input': x.numpy()})[0]
print('output shape', got.shape, 'max abs diff vs PyTorch', float(np.abs(got - ref).max()))
sys.exit(0 if np.abs(got - ref).max() < 1e-3 else 1)
