import unittest

from outils.regenerer_donnees import is_relevant_elective


class TestRelevantElectives(unittest.TestCase):
    def test_keeps_only_the_selected_di3_elective(self):
        self.assertTrue(is_relevant_elective(
            "DI-3-Nouvelles technologies pour la mobilité terrestre - G117"
        ))
        self.assertFalse(is_relevant_elective("CR1-Applications de la physique statique"))
        self.assertFalse(is_relevant_elective("DR2-Cours optionnel"))
        self.assertFalse(is_relevant_elective("DI-2-Réseaux télécoms"))
        self.assertFalse(is_relevant_elective("DI-3-Ville et Village de demain"))
        self.assertTrue(is_relevant_elective("Cours de mathématiques - CM1"))


if __name__ == "__main__":
    unittest.main()
