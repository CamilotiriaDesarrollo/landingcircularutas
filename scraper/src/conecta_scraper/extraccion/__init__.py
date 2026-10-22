"""Extractores deterministas, uno por vía de acceso.

Todos devuelven `list[Candidato]` y ninguno decide si un candidato sirve: eso
lo hace `cascada.py` aplicando el criterio de novedad. Así se puede probar
cada extractor por separado contra una página guardada.
"""
