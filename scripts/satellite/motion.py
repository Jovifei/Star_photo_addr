"""Short range cloud advection for the Himawari-9 1200:1400,1600:1800 pilot tile.
Two 30-minute-spaced observed masks. No numerical forecasts or future masks here.
"""

from __future__ import annotations

import numpy as np
import torch
from torch.nn import functional as F


# Area-mean cloud fraction. Probable and confident pixels follow NOAA's binary split.
def fraction(mask, sites, radius=5):
    result = []
    for s in sites:
        y, x = s["y"], s["x"]
        patch = mask[y - radius : y + radius + 1, x - radius : x + radius + 1]
        good = (patch >= 0) & (patch <= 3)
        result.append(
            float((patch[good] >= 2).mean()) * 100 if good.mean() >= 0.9 else np.nan
        )
    return np.array(result)


@torch.inference_mode()
def motion(older, newer, sites, device="cuda"):
    if older.shape != (200, 200) or newer.shape != older.shape:
        raise ValueError("Expected co-registered Himawari pilot tile")
    if not all(np.isin(m, [-1, 0, 1, 2, 3]).all() for m in (older, newer)):
        raise ValueError("Unknown mask class")
    src = torch.as_tensor(np.stack([older, newer]), dtype=torch.float32, device=device)
    valid = (src >= 0).float()
    im = torch.where(src < 0, 0.0, src / 3.0)
    y, x = torch.meshgrid(
        torch.arange(200, device=device),
        torch.arange(200, device=device),
        indexing="ij",
    )
    xy = torch.stack((x, y), -1).float()
    centers = torch.tensor([[p["x"], p["y"]] for p in sites], device=device)
    if (centers < 15).any() or (centers >= 185).any():
        raise ValueError("outside validated tile")
    # Evaluate translations in bounded groups. Never wrap opposite edges into the scene.
    shifts = xy[0:37:2, 0:37:2].reshape(-1, 2) - 18
    costs = []
    for chunk in shifts.split(48):
        coords = xy.unsqueeze(0) - chunk[:, None, None, :]
        prev = F.grid_sample(
            torch.stack([im[0], valid[0]])[None].expand(len(chunk), -1, -1, -1),
            coords * (2 / 199) - 1,
            mode="nearest",
            align_corners=True,
        )
        good = prev[:, 1] * valid[1]
        delta = torch.abs(prev[:, 0] - im[1]) * good

        # Integral images for a 61 x 61 search context at each site.
        def area(a):
            summed = F.pad(a.cumsum(-1).cumsum(-2), (1, 0, 1, 0))
            a0, b0 = (centers - 30).clamp(0, 200).T
            a1, b1 = (centers + 31).clamp(0, 200).T
            return (
                summed[:, b1, a1]
                - summed[:, b0, a1]
                - summed[:, b1, a0]
                + summed[:, b0, a0]
            )

        count = area(good)
        err = area(delta) / count.clamp_min(1)
        costs.append(torch.where(count >= 1850, err, torch.full_like(err, 2.0)))
    cost = torch.cat(costs)
    still = cost[shifts.square().sum(-1) == 0][0]
    best = (cost + 0.00038 * shifts.norm(dim=-1, keepdim=True)).argmin(0)
    velocity = shifts[best]
    loss = cost[best, torch.arange(len(sites), device=device)]
    gain = (still - loss) / still.clamp_min(0.01)
    moving = (gain > 0.05) & (loss < 0.33) & (still < 1.0) & (velocity.norm(dim=1) > 0)
    velocity = torch.where(moving[:, None], velocity, 0.0)
    now = fraction(newer, sites)
    forecasts, support = [], []
    # AHI scans span 10 minutes. The second frame starts 30 minutes before issue.
    for lead in (1, 2, 3):
        times = torch.linspace(0.80, 1.20, 5, device=device) * ((lead * 60 + 25) / 30.0)
        upwind = centers.float()[None] - velocity[None] * times[:, None, None]
        radius = 5 + 2 * lead
        offsets = xy[: 2 * radius + 1, : 2 * radius + 1].reshape(-1, 2) - radius
        grid = upwind[:, :, None, :] + offsets
        planes = torch.stack([(src[1] >= 2).float(), valid[1]])
        patches = F.grid_sample(
            planes[None].expand(len(times), -1, -1, -1),
            grid * (2 / 199) - 1,
            align_corners=True,
        )
        evidence = patches[:, 1].mean((0, 2))
        forecast = 100 * patches[:, 0].mean((0, 2)) / evidence.clamp_min(0.001)
        ok = (evidence >= 0.90) & moving
        forecasts.append(np.where(ok.cpu().numpy(), forecast.cpu().numpy(), now))
        support.append(ok.cpu().numpy())
    return (
        np.stack(forecasts, axis=1),
        np.stack(support, axis=1),
        velocity.cpu().numpy(),
        gain.cpu().numpy(),
    )
