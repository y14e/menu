@echo off
cd /d "%~dp0"
call npm un @floating-ui/dom @y14e/attributes-utils @y14e/portal @y14e/roving-tabindex
call npm i @floating-ui/dom @y14e/attributes-utils @y14e/portal @y14e/roving-tabindex
