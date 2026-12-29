"""mail

Revision ID: d7b41c8e0f26
Revises: c3a7e52f9b18
Create Date: 2026-12-29 19:48:44.439488

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = 'd7b41c8e0f26'
down_revision: str | Sequence[str] | None = 'c3a7e52f9b18'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  """Upgrade schema."""
  op.create_table(
    'mail_accounts',
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('provider', sa.String(length=20), nullable=False),
    sa.Column('email', sa.String(length=320), nullable=False),
    sa.Column('username', sa.String(length=320), nullable=False),
    sa.Column('encrypted_credentials', sa.Text(), nullable=False),
    sa.Column('history_id', sa.BigInteger(), nullable=True),
    sa.Column('backfill_cursor', sa.Text(), nullable=True),
    sa.Column('backfilled_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('last_synced_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('changed_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('sync_error', sa.Text(), nullable=True),
    sa.Column('stale_notified_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('needs_reconnect', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column('modified_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('deleted_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('mail_accounts_user_id_fkey'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('mail_accounts_pkey')),
    sa.UniqueConstraint('user_id', 'provider', 'email', name='mail_accounts_user_id_provider_email_key'),
  )
  op.create_index(op.f('ix_mail_accounts_created_at'), 'mail_accounts', ['created_at'], unique=False)
  op.create_index(op.f('ix_mail_accounts_deleted_at'), 'mail_accounts', ['deleted_at'], unique=False)
  op.create_index(op.f('ix_mail_accounts_user_id'), 'mail_accounts', ['user_id'], unique=False)
  op.create_table(
    'mail_folders',
    sa.Column('account_id', sa.Uuid(), nullable=False),
    sa.Column('external_id', sa.String(length=1000), nullable=False),
    sa.Column('name', sa.String(length=500), nullable=False),
    sa.Column('role', sa.String(length=20), nullable=True),
    sa.Column('uid_validity', sa.BigInteger(), nullable=True),
    sa.Column('uid_next', sa.BigInteger(), nullable=True),
    sa.Column('mod_seq', sa.BigInteger(), nullable=True),
    sa.Column('remote_count', sa.Integer(), nullable=True),
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column('modified_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('deleted_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['account_id'], ['mail_accounts.id'], name=op.f('mail_folders_account_id_fkey'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('mail_folders_pkey')),
    sa.UniqueConstraint('account_id', 'external_id', name='mail_folders_account_id_external_id_key'),
  )
  op.create_index(op.f('ix_mail_folders_created_at'), 'mail_folders', ['created_at'], unique=False)
  op.create_index(op.f('ix_mail_folders_deleted_at'), 'mail_folders', ['deleted_at'], unique=False)
  op.create_table(
    'mail_messages',
    sa.Column('account_id', sa.Uuid(), nullable=False),
    sa.Column('external_id', sa.String(length=100), nullable=True),
    sa.Column('thread_id', sa.Uuid(), nullable=False),
    sa.Column('message_id', sa.String(length=500), nullable=True),
    sa.Column('references', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('labels', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('subject', sa.String(length=1000), nullable=False),
    sa.Column('sender_name', sa.String(length=500), nullable=True),
    sa.Column('sender_address', sa.String(length=500), nullable=True),
    sa.Column('recipients', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('received_at', sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column('size', sa.BigInteger(), nullable=False),
    sa.Column('unread', sa.Boolean(), nullable=False),
    sa.Column('flagged', sa.Boolean(), nullable=False),
    sa.Column('automated', sa.Boolean(), nullable=False),
    sa.Column('marked_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('encrypted_snippet', sa.Text(), nullable=True),
    sa.Column('attachments', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column('modified_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column('deleted_at', sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['account_id'], ['mail_accounts.id'], name=op.f('mail_messages_account_id_fkey'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('mail_messages_pkey')),
    sa.UniqueConstraint('account_id', 'external_id', name='mail_messages_account_id_external_id_key'),
  )
  op.create_index('ix_mail_messages_account_id_message_id', 'mail_messages', ['account_id', 'message_id'], unique=False)
  op.create_index('ix_mail_messages_account_id_received_at', 'mail_messages', ['account_id', 'received_at'], unique=False)
  op.create_index(op.f('ix_mail_messages_created_at'), 'mail_messages', ['created_at'], unique=False)
  op.create_index(op.f('ix_mail_messages_deleted_at'), 'mail_messages', ['deleted_at'], unique=False)
  op.create_index(op.f('ix_mail_messages_thread_id'), 'mail_messages', ['thread_id'], unique=False)
  op.create_table(
    'mail_bodies',
    sa.Column('message_id', sa.Uuid(), nullable=False),
    sa.Column('encrypted', sa.LargeBinary(), nullable=False),
    sa.ForeignKeyConstraint(['message_id'], ['mail_messages.id'], name=op.f('mail_bodies_message_id_fkey'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('message_id', name=op.f('mail_bodies_pkey')),
  )
  op.create_table(
    'mail_placements',
    sa.Column('message_id', sa.Uuid(), nullable=False),
    sa.Column('folder_id', sa.Uuid(), nullable=False),
    sa.Column('uid', sa.BigInteger(), nullable=True),
    sa.ForeignKeyConstraint(['folder_id'], ['mail_folders.id'], name=op.f('mail_placements_folder_id_fkey'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['message_id'], ['mail_messages.id'], name=op.f('mail_placements_message_id_fkey'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('message_id', 'folder_id', name=op.f('mail_placements_pkey')),
    sa.UniqueConstraint('folder_id', 'uid', name='mail_placements_folder_id_uid_key'),
  )


def downgrade() -> None:
  """Downgrade schema."""
  op.drop_table('mail_placements')
  op.drop_table('mail_bodies')
  op.drop_index(op.f('ix_mail_messages_thread_id'), table_name='mail_messages')
  op.drop_index(op.f('ix_mail_messages_deleted_at'), table_name='mail_messages')
  op.drop_index(op.f('ix_mail_messages_created_at'), table_name='mail_messages')
  op.drop_index('ix_mail_messages_account_id_received_at', table_name='mail_messages')
  op.drop_index('ix_mail_messages_account_id_message_id', table_name='mail_messages')
  op.drop_table('mail_messages')
  op.drop_index(op.f('ix_mail_folders_deleted_at'), table_name='mail_folders')
  op.drop_index(op.f('ix_mail_folders_created_at'), table_name='mail_folders')
  op.drop_table('mail_folders')
  op.drop_index(op.f('ix_mail_accounts_user_id'), table_name='mail_accounts')
  op.drop_index(op.f('ix_mail_accounts_deleted_at'), table_name='mail_accounts')
  op.drop_index(op.f('ix_mail_accounts_created_at'), table_name='mail_accounts')
  op.drop_table('mail_accounts')
