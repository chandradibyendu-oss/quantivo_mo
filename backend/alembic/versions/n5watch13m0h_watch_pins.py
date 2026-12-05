"""Store the stocks a trader pins for the watchlist.

Revision ID: n5watch13m0h
Revises: m4amount12l9g
Create Date: 2026-11-06 14:20:00.000000

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "n5watch13m0h"
down_revision = "m4amount12l9g"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "watch_pins",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("symbol", sa.String(length=32), nullable=False),
        sa.Column("exchange", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("user_id", "symbol", "exchange", name="uq_watch_pins_user_symbol"),
        sa.CheckConstraint("char_length(symbol) > 0", name="ck_watch_pins_symbol"),
        sa.CheckConstraint("exchange IN ('NSE', 'BSE')", name="ck_watch_pins_exchange"),
    )
    op.create_index("ix_watch_pins_user_id", "watch_pins", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_watch_pins_user_id", table_name="watch_pins")
    op.drop_table("watch_pins")
