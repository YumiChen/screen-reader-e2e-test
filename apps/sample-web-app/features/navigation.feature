Feature: Landmarks and navigation

  Background:
    Given VoiceOver is running
    And I am on the home page

  Scenario: Main navigation landmark is exposed
    When I move to the next landmark
    Then the announcement should match /navigation|Main/

  Scenario: Current page link is identified
    When I navigate to the "Home" link
    Then the announcement should contain "Home"
    And the announcement should contain "link"
