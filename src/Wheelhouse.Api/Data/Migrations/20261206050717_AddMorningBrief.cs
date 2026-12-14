using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Wheelhouse.Api.Data.Migrations;

/// <inheritdoc />
public partial class AddMorningBrief : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "BriefMinutes",
            table: "ReminderSubscriptions",
            type: "integer",
            nullable: true);

        migrationBuilder.AddColumn<DateOnly>(
            name: "BriefSentOn",
            table: "ReminderSubscriptions",
            type: "date",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "BriefMinutes",
            table: "ReminderSubscriptions");

        migrationBuilder.DropColumn(
            name: "BriefSentOn",
            table: "ReminderSubscriptions");
    }
}
