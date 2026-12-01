---
name: add-lesson-content
description: Rules and templates for safely adding or updating lessons, exercises, and creative sparks in Content.kt and CutsceneContent.kt while keeping ContentAuditTest.kt, CutsceneContentTest.kt, and .github/workflows/content-audit.yml green.
---

# Add Lesson Content

Use this skill whenever adding or editing units, lessons, exercises, or lesson-intro sparks in `com.lingo.app`.

## Source Files
- Curriculum catalogue: `app/src/main/java/com/lingo/app/data/Content.kt` (`LingoContent`)
- Lesson-intro creative sparks: `app/src/main/java/com/lingo/app/data/CutsceneContent.kt` (`CutsceneContent.sparks`)
- Assessment & CEFR banks: `app/src/main/java/com/lingo/app/data/LevelSystem.kt` (`LingoLevels`)
- Automated audits: `app/src/test/java/com/lingo/app/ContentAuditTest.kt` and `app/src/test/java/com/lingo/app/CutsceneContentTest.kt`

## Non-Negotiable Rules
1. **Stable, unique IDs**:
   - Every `Unit`, `Lesson`, and `Exercise` ID must be globally unique and match `^[A-Za-z0-9_-]{1,80}$` (required by `ReviewQueue` persistence).
   - Never rename or reuse an existing `Exercise.id` once shipped; `ProgressStore` stores `review_items` by `Exercise.id`.
2. **Lesson & exercise invariants** (enforced by `ContentAuditTest.kt`):
   - Every `Unit.lessons` entry must match `LingoContent.lessons` and set `lesson.unitId == unit.id`.
   - Every `Lesson` must have at least one slide and at least one exercise.
   - Auto-scorable exercises (`CHOICE`, `LISTENING`, `FILL_BLANK`) must have **exactly 4 options**, a valid `correctIndex in 0..3`, and a non-blank `explanation`.
   - Creative `WRITE` tasks must have `minWords > 0`, `checklist.size >= 3`, a non-blank `modelAnswer`, and `options.isEmpty()`. They are automatically excluded from `LingoContent.reviewableExercises` and `ReviewQueue`.
3. **Matching creative spark** (enforced by `CutsceneContentTest.kt`):
   - `CutsceneContent.sparks.keys` must match `LingoContent.lessons.map { it.id }` **1-to-1**.
   - Every `LessonSpark` needs a non-blank `prompt` and **2 or 3** `SparkChip` items with unique non-blank `label`s and non-blank `example`s.
4. **Update count assertions intentionally**:
   - `ContentAuditTest.kt` currently asserts `units.size == 6`, `lessons.size == 20`, and `creativeTasks.size == 20`. Update those expectations only when intentionally expanding the curriculum.

## Verification
Run the exact CI audit commands from `LingoEnglish-main/`:
```bash
./gradlew :app:testDebugUnitTest --tests "com.lingo.app.ContentAuditTest" --tests "com.lingo.app.CutsceneContentTest" --no-daemon --max-workers=2 --console=plain
./gradlew :app:lintDebug --no-daemon --max-workers=2 --console=plain
./gradlew --stop
```
