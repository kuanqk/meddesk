from django.contrib import admin

from .models import StaffMember


@admin.register(StaffMember)
class StaffMemberAdmin(admin.ModelAdmin):
    list_display = ("name", "role", "clinic", "macdent_id", "macdent_id_aliases", "color", "is_active")
    list_filter = ("role", "clinic", "is_active")
    search_fields = ("name", "macdent_id")
