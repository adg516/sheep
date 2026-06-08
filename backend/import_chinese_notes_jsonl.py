from __future__ import annotations

import argparse
from pathlib import Path

from sqlmodel import Session

from app.db import engine, init_db
from app.services.import_mcq import import_chinese_notes_jsonl


def main() -> None:
    parser = argparse.ArgumentParser(description="Import the enriched Chinese Notes quiz JSONL deck.")
    parser.add_argument("path", type=Path, help="Path to chinese_notes_quiz_questions_enriched.jsonl")
    parser.add_argument(
        "--no-update-existing",
        action="store_true",
        help="Skip existing external IDs instead of updating them",
    )
    args = parser.parse_args()

    init_db()
    with Session(engine) as session:
        summary = import_chinese_notes_jsonl(
            session,
            args.path,
            update_existing=not args.no_update_existing,
        )
        session.commit()

    print(
        "Chinese Notes import: {created_questions} created, {updated_existing} updated, "
        "{skipped_existing} skipped.".format(**summary)
    )


if __name__ == "__main__":
    main()
