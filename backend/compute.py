"""One lock for heavy / non-thread-safe work.

Compensation (BLAS), statistics (scipy / statsmodels / scikit-posthocs) and
figure rendering (matplotlib global style) run one at a time. Requests then
queue instead of running dozens of these in parallel threads, which crashed
the API when the stats panel fired several large requests in a row.
"""

import threading

HEAVY = threading.RLock()
