"""Add composite indexes for frequent log and list queries.

Revision ID: 0010
Revises: 0009
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index("ix_audit_logs_actor_created", "audit_logs", ["actor_id", "created_at"])
    op.create_index("ix_sources_wiki_created", "sources", ["wiki_id", "created_at"])
    op.create_index(
        "ix_agent_runs_wiki_user_created",
        "agent_runs",
        ["wiki_id", "created_by_id", "created_at"],
    )
    op.create_index(
        "ix_question_runs_wiki_user_created",
        "question_runs",
        ["wiki_id", "user_id", "created_at"],
    )
    op.create_index(
        "ix_drafts_wiki_status_created",
        "drafts",
        ["wiki_id", "status", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_drafts_wiki_status_created", table_name="drafts")
    op.drop_index("ix_question_runs_wiki_user_created", table_name="question_runs")
    op.drop_index("ix_agent_runs_wiki_user_created", table_name="agent_runs")
    op.drop_index("ix_sources_wiki_created", table_name="sources")
    op.drop_index("ix_audit_logs_actor_created", table_name="audit_logs")
