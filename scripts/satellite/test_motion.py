import unittest

import numpy as np
from motion import fraction, motion


class PilotTests(unittest.TestCase):
    def test_known_shift(self):
        rng = np.random.default_rng(12)
        before = rng.integers(0, 4, (200, 200), dtype=np.int8)
        after = np.full_like(before, -1)
        after[:-4, 6:] = before[4:, :-6]
        result, ok, v, gain = motion(before, after, [dict(x=100, y=100)])
        np.testing.assert_array_equal(v, [[6, -4]])
        self.assertTrue(ok.all() and (gain > 0.98).all())
        self.assertTrue(np.all((result >= 0) & (result <= 100)))

    def test_flat_and_unknown(self):
        a = np.zeros((200, 200), dtype=np.int8)
        s = [dict(x=100, y=100)]
        pred, ok, v, _ = motion(a, a, s)
        self.assertTrue((v == 0).all() and not ok.any() and (pred == 0).all())
        self.assertTrue(np.isnan(fraction(a - 1, s)).all())
        with self.assertRaises(ValueError):
            motion(a, a + 4, s)
        with self.assertRaises(ValueError):
            motion(a, a, [dict(x=4, y=100)])
        with self.assertRaises(ValueError):
            motion(a[:140], a, s)

    def test_no_wrapped_upwind_data(self):
        a = np.random.default_rng(13).integers(0, 4, (200, 200), dtype=np.int8)
        b = np.full_like(a, -1)
        b[:, 10:] = a[:, :-10]
        pts = [dict(x=56, y=100)]
        pred, ok, v, _ = motion(a, b, pts)
        self.assertTrue(ok[0, 0] and not ok[0, 2])
        self.assertEqual(pred[0, 2], fraction(b, pts)[0])


if __name__ == "__main__":
    unittest.main()
