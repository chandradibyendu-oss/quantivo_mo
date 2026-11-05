"""Drop the protection default so a limit order can store no protection.

Revision ID: l3protect11k8f
Revises: k2order10j7e
Create Date: 2026-10-29 00:20:00.000000

"""

from alembic import op

revision = "l3protect11k8f"
down_revision = "k2order10j7e"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE order_intents ALTER COLUMN market_protection_percent DROP DEFAULT")


def downgrade() -> None:
    op.execute("ALTER TABLE order_intents ALTER COLUMN market_protection_percent SET DEFAULT 1")
