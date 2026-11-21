# Easier household game — November 21, 2026

After the household found the previous games too difficult, the next full game targets approximately 25% lower difficulty. This is an editorial adjustment, not a measured reduction in difficulty.

The generation guide now favors familiar subjects, common vocabulary, recognizable works and people, and a useful second hint where needed. Five rows still increase in difficulty; Double Jeopardy remains harder overall. Wordplay uses familiar phrases and a direct mechanic. Final Jeopardy offers a moderate deduction with two converging hints. Category, clue and Final repairs receive the same difficulty guidance.

Release `household-easier-2026-11-21` generates exactly one new game through the configured OpenAI API: two 30-clue rounds, three Daily Doubles, and one Final. It uses the existing bounded generation budget and validation. The new board is inserted first, preserving unused stock, repair work, played-clue history and champion records. Both played and unplayed stock are supplied to duplicate detection. Automatic recurring refill remains paused unless explicitly enabled.

The persisted release marker prevents another generation on restart or replay after consumption. A completed generation checkpoint is reused if installation is interrupted. Existing boards keep their original difficulty; future generation and repairs use the adjusted editorial guide.
