"""Cancellation shared by blocking spreadsheet and PDF-table operations."""


class Cancelled(Exception):
    """The browser stopped waiting, so the conversion was abandoned."""
