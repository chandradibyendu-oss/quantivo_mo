"""channel preferences

Revision ID: o6pref14n1i
Revises: n5watch13m0h
Create Date: 2026-12-13 01:55:00.000000

"""

import sqlalchemy as sa
from alembic import op

revision = "o6pref14n1i"
down_revision = "n5watch13m0h"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "channel_preferences",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("source_channel_id", sa.UUID(), nullable=False),
        sa.Column("default_product", sa.String(length=16), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "default_product IS NULL OR default_product IN ('MIS', 'CNC')",
            name=op.f("ck_channel_preferences_default_product"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_channel_preferences_user_id"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["source_channel_id"],
            ["source_channels.id"],
            name=op.f("fk_channel_preferences_source_channel_id"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_channel_preferences")),
        sa.UniqueConstraint(
            "user_id",
            "source_channel_id",
            name="uq_channel_preferences_user_channel",
        ),
    )
    op.create_index(
        op.f("ix_channel_preferences_user_id"),
        "channel_preferences",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_channel_preferences_source_channel_id"),
        "channel_preferences",
        ["source_channel_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_channel_preferences_source_channel_id"), table_name="channel_preferences")
    op.drop_index(op.f("ix_channel_preferences_user_id"), table_name="channel_preferences")
    op.drop_table("channel_preferences")
