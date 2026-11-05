"""A call can be stored before the stop arrives.

Revision ID: j1levels09i6d
Revises: i0bars08h5c
Create Date: 2026-10-28 17:10:00.000000

"""

import sqlalchemy as sa
from alembic import op

revision = "j1levels09i6d"
down_revision = "i0bars08h5c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE signals DROP CONSTRAINT IF EXISTS ck_signals_prices_positive")
    op.alter_column("signals", "stop_loss", existing_type=sa.Numeric(18, 4), nullable=True)
    op.execute(
        "ALTER TABLE signals ADD CONSTRAINT ck_signals_prices_positive "
        "CHECK (trigger_price > 0 AND (stop_loss IS NULL OR stop_loss > 0))"
    )


def downgrade() -> None:
    op.execute("UPDATE signals SET stop_loss = trigger_price WHERE stop_loss IS NULL")
    op.execute("ALTER TABLE signals DROP CONSTRAINT IF EXISTS ck_signals_prices_positive")
    op.alter_column("signals", "stop_loss", existing_type=sa.Numeric(18, 4), nullable=False)
    op.execute(
        "ALTER TABLE signals ADD CONSTRAINT ck_signals_prices_positive "
        "CHECK (trigger_price > 0 AND stop_loss > 0)"
    )
